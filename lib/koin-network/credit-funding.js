"use strict";
const { uint } = require("./policy");
function preferences(freeOnly = false, paidFirst = false) {
  if (typeof freeOnly !== "boolean") throw Error("Invalid Free only preference");
  if (typeof paidFirst !== "boolean") throw Error("Invalid paid credit priority");
  if (freeOnly && paidFirst) throw Error("Free only and paid-first cannot both be enabled");
}
// A quote allocates its ceiling in the chosen order. The caller checks BOTH
// sources: the remainder can exceed its balance when funds are insufficient.
// The same function consumes the reserved portions for each delivered prefix.
function split(amount, freeAvailable, paidAvailable, paidFirst = false) {
  const total = uint(amount), free = uint(freeAvailable), paid = uint(paidAvailable);
  const first = paidFirst ? (paid < total ? paid : total) : (free < total ? free : total);
  return paidFirst ? { free: total - first, paid: first } : { free: first, paid: total - first };
}
function splitMembership(amount, freeAvailable, membershipAvailable, paidAvailable, paidFirst = false) {
  let left = uint(amount);
  const paid = paidFirst ? (uint(paidAvailable) < left ? uint(paidAvailable) : left) : 0n; left -= paid;
  const free = uint(freeAvailable) < left ? uint(freeAvailable) : left; left -= free;
  const membership = uint(membershipAvailable) < left ? uint(membershipAvailable) : left; left -= membership;
  // Preserve the legacy paid-first remainder convention: overflow is free,
  // causing the caller's capacity check to reject rather than exceed paid holds.
  return paidFirst ? { free: free + left, membership, paid } : { free, membership, paid: left };
}
module.exports = { preferences, split, splitMembership };
