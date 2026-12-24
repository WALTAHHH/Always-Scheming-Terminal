/**
 * Tells a store deal ("Pikmin 4 ... is $20 off") from news, by title. A price
 * offer to shoppers is never a signal and never `sales` news. Decision 041.
 *
 * A match hides a story from signals, so only clear offers match. Launches
 * ("is now on sale for $799") and vaguer deals ("is on sale") are left to the scoring prompt.
 */

const AMOUNT = String.raw`(?:[$£€]\s?\d[\d.,]*|\d+\s?%)`;

const OFFERS = [
  // "$20 off", but not "40% off its peak".
  new RegExp(String.raw`(?:${AMOUNT}|\bhalf)\s+off\b(?!\s+(?:its|their|from|of|the|a|peak|highs?|all[-\s]time|record)\b)`, "i"),
  // "Save $50 on", but not "save $700 million".
  new RegExp(String.raw`\bsave\s+(?:up to\s+)?${AMOUNT}\s+(?:on|off|when|with)\b`, "i"),
  /\b(?:all[-\s]time|record)[-\s]low price\b/i,
  /\blowest price (?:ever|yet)\b/i,
  /^(?:the )?(?:best|today['’]s best)\b.*\bdeals\b/i,
];

/** Words of business news, which an offer to shoppers does not use. */
const BUSINESS_NEWS = new RegExp(
  String.raw`\b(?:` +
    [
      "revenues?", "earnings", "profits?", "costs?", "market cap", "valuation", "shares?", "stock", "trades?", "trading",
      "investors?", "stake", "funding", "venture", "vc", "m&a", "acqui\\w+", "merger",
      "lays? off", "layoffs?", "job cuts", "restructur\\w+",
      "sue[sd]?", "lawsuit", "probes?", "regulators?", "ftc", "cma",
      "fees?", "commissions?", "royalt(?:y|ies)", "developers", "publishers",
      "price cut", "permanent(?:ly)?", "fine[sd]?", "52-week", "workforce", "delay\\w*", "best (?:year|quarter|month|buy)",
      "wip(?:es?|ed|ing)", "knock\\w*", "slash\\w*", "shav\\w*", "takes?", "sinks?", "slump\\w*", "sells", "circana", "newzoo", "outsell\\w*", "outsold", "spending",
      "record(?![-\\s]+low)", "(?:million|sold)\\b.*\\b(?:copies|units)", "(?:copies|units) sold",
      "sales (?:up(?! to\\b)|down|ris|rose|fall|fell|grow|grew|jump|drop|surg)\\w*",
    ].join("|") +
    String.raw`)\b`,
  "i"
);

export function isStoreDeal(title: string): boolean {
  return OFFERS.some((p) => p.test(title)) && !BUSINESS_NEWS.test(title);
}
