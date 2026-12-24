/**
 * Tells a store deal ("Pikmin 4 ... is $20 off") from news, by title. A price
 * offer to shoppers is never a signal and never `sales` news. Decision 041.
 */

/** Titles that offer something to shoppers. */
const OFFERS = [
  /(?:[$£€]\s?\d[\d.,]*|\d+\s?%|\bhalf)\s+off\b/i,
  /\bsave\s+(?:up to\s+)?(?:[$£€]\s?\d|\d+\s?%)/i,
  /\b(?:all[-\s]time|record|historic(?:al)?|new)[-\s]+low\s+(?:price|of\s+[$£€])/i,
  /\blowest[-\s]+(?:ever\s+)?price\b/i,
  /\bon sale (?:for|from|at)\b/i,
  /\b(?:is|are|now|currently|still)\s+on sale\b(?! (?:in|on|since|worldwide|globally))/i,
  /\b(?:best|today['’]s|early|daily|weekend)\b.*\bdeals\b/i,
  /\b(?:black friday|cyber monday|prime day|boxing day)\b.*\bdeals?\b/i,
  /\b(?:winter|summer|spring|autumn|fall|holiday|christmas|black friday)\s+sale\b/i,
  /\bdiscounts? (?:of|on|up to)\b/i,
];

/** Titles that report how something sold, or a price that is not a shopper's. */
const BUSINESS_NEWS =
  /\b(?:revenues?|earnings|record(?![-\s]+low)|(?:million|sold)\b.*\b(?:copies|units)|(?:copies|units) sold|(?:sales|spending) (?:up(?! to\b)|down|ris|rose|fall|fell|grow|grew|jump|drop|surg)\w*|shares?|stock|valuation|investors?|stake|fees?|commissions?|royalt(?:y|ies)|developers|publishers|lawsuit|sues?|regulators?)\b/i;

export function isStoreDeal(title: string): boolean {
  return OFFERS.some((p) => p.test(title)) && !BUSINESS_NEWS.test(title);
}
