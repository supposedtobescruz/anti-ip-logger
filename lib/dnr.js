import {
  RESOURCE_TYPES,
  PRIORITY,
  RULE_BASE,
  BASE_SPAN,
  MAX_DYNAMIC_RULES,
} from "./constants.js";

let applyQueue = Promise.resolve();

function serialize(task) {
  const next = applyQueue.then(task, task);
  applyQueue = next.catch(() => {});
  return next;
}

export function isOwnRule(rule) {
  return Object.values(RULE_BASE).some((base) => rule.id >= base && rule.id < base + BASE_SPAN);
}

export async function getDynamicRules() {
  return chrome.declarativeNetRequest.getDynamicRules();
}

export async function applyDynamicRules(rules) {
  return serialize(async () => {
    if (rules.length > MAX_DYNAMIC_RULES) {
      throw new Error(`Dynamic rule limit exceeded: ${rules.length} > ${MAX_DYNAMIC_RULES}`);
    }
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeRuleIds = existing.filter(isOwnRule).map((rule) => rule.id);
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds,
      addRules: rules,
    });
    return { removed: removeRuleIds.length, added: rules.length };
  });
}

export async function applySessionRules(rules) {
  return serialize(async () => {
    if (rules.length > MAX_DYNAMIC_RULES) {
      throw new Error(`Session rule limit exceeded: ${rules.length} > ${MAX_DYNAMIC_RULES}`);
    }
    const existing = await chrome.declarativeNetRequest.getSessionRules();
    const removeRuleIds = existing.filter(isOwnRule).map((rule) => rule.id);
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds,
      addRules: rules,
    });
    return { removed: removeRuleIds.length, added: rules.length };
  });
}

export async function applyStaticRuleset(enabled) {
  const current = await chrome.declarativeNetRequest.getEnabledRulesets();
  if (enabled && !current.includes("core")) {
    await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: ["core"] });
  }
  if (!enabled && current.includes("core")) {
    await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: ["core"] });
  }
  return { enabled };
}

export function chooseWebRtcAction({ policy, last, currentValue } = {}) {
  if (typeof policy !== "string" || policy === "") return "skip";
  const marker = typeof last === "string" ? last : "";
  if (policy === "default") {
    return marker !== "" && marker !== "default" ? "clear" : "skip";
  }
  if (marker === policy && currentValue === policy) return "skip";
  return "apply";
}

function webRtcPrivacySetting() {
  if (!chrome.privacy || !chrome.privacy.network || !chrome.privacy.network.webRTCIPHandlingPolicy) {
    return null;
  }
  return chrome.privacy.network.webRTCIPHandlingPolicy;
}

export async function readWebRtcPolicy() {
  const setting = webRtcPrivacySetting();
  if (!setting) {
    return { ok: false, reason: "privacy-api-unavailable" };
  }
  try {
    const current = await setting.get({});
    return { ok: true, value: current.value, levelOfControl: current.levelOfControl };
  } catch {
    return { ok: false, reason: "privacy-api-error" };
  }
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

export async function applyWebRtcPolicy(policy) {
  const setting = webRtcPrivacySetting();
  if (!setting) {
    return { ok: false, reason: "privacy-api-unavailable", error: "privacy-api-unavailable" };
  }
  let current;
  try {
    current = await setting.get({});
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
  if (current && current.levelOfControl === "not_controllable") {
    return { ok: false, reason: "not-controllable", error: "not-controllable" };
  }
  if (policy === "default") {
    try {
      await setting.clear({});
      return { ok: true, value: current ? current.value : undefined };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }
  try {
    await setting.set({ value: policy });
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
  try {
    const verify = await setting.get({});
    if (!verify || verify.value !== policy) {
      return { ok: false, error: `applied value mismatch: expected ${policy}` };
    }
    return { ok: true, value: policy };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
}

export function buildTabAllowRules(tabAllows) {
  const rules = [];
  let index = 0;
  for (const [tabIdText, value] of Object.entries(tabAllows || {})) {
    const tabId = Number(tabIdText);
    if (!Number.isFinite(tabId) || !value || !value.domain) continue;
    rules.push({
      id: RULE_BASE.tabAllow + index,
      priority: PRIORITY.tabAllow,
      action: { type: "allow" },
      condition: {
        requestDomains: [value.domain],
        resourceTypes: RESOURCE_TYPES,
        tabIds: [tabId],
      },
    });
    index += 1;
  }
  return rules;
}

export async function dnrStatus() {
  const [dynamicRules, enabledRulesets] = await Promise.all([
    chrome.declarativeNetRequest.getDynamicRules(),
    chrome.declarativeNetRequest.getEnabledRulesets(),
  ]);
  return {
    dynamicRules: dynamicRules.length,
    staticRulesetEnabled: enabledRulesets.includes("core"),
    maxDynamicRules: MAX_DYNAMIC_RULES,
  };
}

const ICON_SETS = {
  blocked: "assets/icons",
  warn: "assets/icons-warn",
  idle: "assets/icons-clean",
};

function iconPathSet(dir) {
  return {
    "16": `${dir}/icon-16.png`,
    "32": `${dir}/icon-32.png`,
    "48": `${dir}/icon-48.png`,
    "128": `${dir}/icon-128.png`,
  };
}

export function setTabIcon(tabId, verdict) {
  const dir = ICON_SETS[verdict] || ICON_SETS.idle;
  chrome.action.setIcon({ tabId, path: iconPathSet(dir) }).catch(() => {});
}

export function setActionBadge(tabId, text, color = "#a51f1f") {
  const options = tabId ? { tabId } : {};
  chrome.action.setBadgeText({ ...options, text: text || "" }).catch(() => {});
  if (text) chrome.action.setBadgeBackgroundColor({ ...options, color }).catch(() => {});
}
