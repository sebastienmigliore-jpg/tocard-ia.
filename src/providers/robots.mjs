function patternMatches(pattern, pathname) {
  const anchored = pattern.endsWith("$");
  const value = anchored ? pattern.slice(0, -1) : pattern;
  const regex = value.split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${regex}${anchored ? "$" : ""}`).test(pathname);
}

export function robotsPolicy(robotsText, pathname, userAgent = "TOCARD-IA/1.0") {
  const groups = [];
  let group = null;
  for (const rawLine of String(robotsText ?? "").split(/\r?\n/)) {
    const line = rawLine.split("#", 1)[0].trim();
    if (!line) continue;
    const [rawKey, ...rest] = line.split(":");
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") {
      if (!group || group.rules.length) {
        group = { agents: [], rules: [], crawlDelay: null };
        groups.push(group);
      }
      group.agents.push(value.toLowerCase());
    } else if (group && (key === "allow" || key === "disallow") && value) {
      group.rules.push({ allow: key === "allow", path: value });
    } else if (group && key === "crawl-delay" && Number.isFinite(Number(value))) {
      group.crawlDelay = Number(value) * 1_000;
    }
  }

  const bot = userAgent.toLowerCase();
  const specificGroups = groups.filter((item) => item.agents.some((agent) => agent !== "*" && bot.startsWith(agent)));
  const selectedGroups = specificGroups.length
    ? specificGroups
    : groups.filter((item) => item.agents.includes("*"));
  const rules = selectedGroups.flatMap((item) => item.rules)
    .filter((rule) => patternMatches(rule.path, pathname))
    .sort((left, right) => (
      right.path.replace(/[*$]/g, "").length - left.path.replace(/[*$]/g, "").length
      || Number(right.allow) - Number(left.allow)
    ));
  const delayMs = Math.max(0, ...selectedGroups.map((item) => item.crawlDelay ?? 0));
  return { allowed: rules.length === 0 || rules[0].allow, delayMs };
}
