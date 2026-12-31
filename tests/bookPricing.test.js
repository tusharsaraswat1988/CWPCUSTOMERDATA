const test = require('node:test');
const assert = require('node:assert/strict');
const { quoteSolar, estimatePanels } = require('../public/js/book-pricing.js');

test('approved AMC totals and savings for 20 kW / 550 W', () => {
  const panels = estimatePanels(20, 550);
  assert.equal(panels, 37);
  const quote = quoteSolar(panels);
  assert.deepEqual(quote.plans.map(p => p.total), [1850,3422.5,6290]);
  assert.deepEqual(quote.plans.map(p => p.savings), [0,277.5,1110]);
  assert.deepEqual(quote.plans.map(p => p.visits), [1,2,4]);
});
test('minimum applies to base visit before discount', () => {
  assert.deepEqual(quoteSolar(1).plans.map(p => p.total), [800,1480,2720]);
  assert.equal(quoteSolar(13).base,800);
  assert.equal(quoteSolar(14).base,840);
});
test('slab boundaries and custom quotation', () => {
  assert.equal(quoteSolar(30).rate,60);
  assert.equal(quoteSolar(31).rate,50);
  assert.equal(quoteSolar(100).base,5000);
  assert.deepEqual(quoteSolar(101),{custom:true});
});
test('invalid input never receives a price', () => {
  for (const n of [NaN,Infinity,0,-1,2.5,100001]) assert.equal(quoteSolar(n),null);
  for (const kw of [NaN,Infinity,0,-1,100001]) assert.equal(estimatePanels(kw,550),null);
  assert.equal(estimatePanels(5,0),null);
});
