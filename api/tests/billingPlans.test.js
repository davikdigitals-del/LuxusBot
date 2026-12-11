import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupEnv } from './helpers.js';

setupEnv();

const { PLANS, planById, planLimits, getPublicPlans, startSignupCheckout } = await import('../src/services/billingService.js');
const { isSubscriptionActive, PLAN_IDS } = await import('../src/utils/subscriptionState.js');
const { Business } = await import('../src/models/index.js');
const { consumeAiMessage } = await import('../src/services/usageService.js');

test('three monthly plans at the agreed prices', () => {
  assert.deepEqual(PLAN_IDS, ['pro', 'individual', 'enterprise']);
  assert.equal(PLANS.pro.priceUsd, 60);
  assert.equal(PLANS.individual.priceUsd, 360);
  assert.equal(PLANS.enterprise.priceUsd, 980);
  assert.equal(planById('nope'), null);
});

test('bigger plans get more of everything', () => {
  const [a, b, c] = ['pro', 'individual', 'enterprise'].map((id) => planLimits(PLANS[id]));
  for (const key of ['messagesPerMonth', 'maxTeamMembers', 'maxKnowledgeBaseMB']) {
    assert.ok(a[key] < b[key] && b[key] < c[key], key);
  }
});

test('no AI cost cap by default (budget 0 = off)', () => {
  assert.equal(planLimits(PLANS.pro).aiBudgetUsd, 0);
});

test('free access is permanent and paid plans are active inside their paid period', () => {
  const end = new Date(Date.now() + 86400000);
  for (const plan of PLAN_IDS) assert.equal(isSubscriptionActive({ plan, currentPeriodEnd: end }), true);
  assert.equal(isSubscriptionActive({ plan: 'none', status: 'none' }), true);
});

test('free AI quota uses Enterprise capacity even when the stored limit is zero', async () => {
  const originalFindOneAndUpdate = Business.findOneAndUpdate;
  let query;
  Business.findOneAndUpdate = (filter) => {
    query = filter;
    return { select: () => ({ _id: 'free-business' }) };
  };

  try {
    assert.deepEqual(await consumeAiMessage('free-business'), { allowed: true });
    assert.ok(query['subscription.plan'].$in.includes('none'));
    assert.deepEqual(query.$or[0], { 'subscription.plan': 'none' });
    assert.equal(query.$expr.$and[0].$lt[1].$cond[1], 50000);
  } finally {
    Business.findOneAndUpdate = originalFindOneAndUpdate;
  }
});

test('public plan list says plans are unavailable without Kora credentials and currency', async () => {
  const plans = await getPublicPlans();
  assert.equal(plans.length, 3);
  assert.ok(plans.every((p) => p.configured === false));
  assert.ok(plans.every((p) => p.paymentCurrency === ''));
});

test('checkout refuses an unknown plan or missing Kora configuration, before touching the network', async () => {
  const base = { email: 'a@b.co', firstName: 'A', lastName: 'B', businessName: 'Acme' };
  await assert.rejects(() => startSignupCheckout({ ...base, plan: 'free' }), /choose a plan/i);
  await assert.rejects(() => startSignupCheckout({ ...base, plan: 'pro' }), /not configured/i);
});
