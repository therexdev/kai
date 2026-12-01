"use strict";
const P=require("../koin-network/job-protocol"),Native=require("../koin-network/native-chat"),{fail}=require("../credit-api-keys");
/** Use admission's own meter, including system text, tool schemas and evidence.
 * This is a read-only quote: no job, inference, reservation or debit is created. */
function outputLimit(ledger,input,at) {
 const tariff=ledger.meter.tariffs().find(t=>t.model===input.model);
 if(!tariff)throw fail("Choose an available KAI model");
 try {
  const messages=input.tools?Native.encode(input.messages,input.tools):P.messages(input.messages);
  const quote=ledger.meter.quote(ledger.target.domain,tariff.model,tariff.version,messages,1,at);
  return Math.min(tariff.maxOutputTokens,tariff.contextTokens-quote.inputTokens);
 } catch(error) {
  if(/context limit|prompt too large|payload too large|invalid messages/i.test(error.message))throw fail("This chat has reached the model's context limit. Your saved chat is kept; start a new chat to continue.",400);
  throw error;
 }
}
module.exports={outputLimit};
