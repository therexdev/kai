"use strict";
const terms = [1,3,6,12];
const plans = [
  { tier:1,name:"Silver",monthlyCredits:1000,monthlyCents:[700,600,550,500] },
  { tier:2,name:"Gold",monthlyCredits:3000,monthlyCents:[900,800,750,700] },
  { tier:3,name:"Diamond",monthlyCredits:5000,monthlyCents:[1100,1000,950,900] },
];
function plan(tier,months) {
  const p = plans.find(v => v.tier === tier), i = terms.indexOf(months);
  if (!p || i < 0) throw Error("Choose a membership and billing period");
  return { ...p, months, totalCents:p.monthlyCents[i]*months };
}
module.exports = { plans, terms, plan };
