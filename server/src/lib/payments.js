import config from '../config.js';
import { randomToken } from './crypto.js';

/**
 * Payment provider abstraction.
 *
 * The built-in "test" provider mirrors how hosted gateways (Stripe, Adyen,
 * Braintree) work: the browser never sends card numbers to this server, only an
 * opaque payment token. Card data therefore never touches PopcornPulse, which
 * keeps the platform out of PCI-DSS scope.
 *
 * Test tokens:
 *   tok_visa, tok_mastercard, tok_amex   → approved
 *   tok_chargeDeclined                   → declined (card_declined)
 *   tok_insufficientFunds                → declined (insufficient_funds)
 *
 * To go live, implement charge()/refund() for a real gateway with the same
 * return shape and select it with PAYMENT_PROVIDER.
 */
const TEST_APPROVED = new Set(['tok_visa', 'tok_mastercard', 'tok_amex']);
const TEST_DECLINES = {
  tok_chargeDeclined: 'card_declined',
  tok_insufficientFunds: 'insufficient_funds',
};

export const TEST_PAYMENT_TOKENS = [...TEST_APPROVED, ...Object.keys(TEST_DECLINES)];

const providers = {
  test: {
    name: 'test',
    async charge({ amountCents, paymentToken }) {
      if (amountCents === 0) return { ok: true, providerRef: `test_free_${randomToken(12)}` };
      if (TEST_APPROVED.has(paymentToken)) return { ok: true, providerRef: `test_ch_${randomToken(12)}` };
      return {
        ok: false,
        providerRef: `test_fail_${randomToken(12)}`,
        failureReason: TEST_DECLINES[paymentToken] || 'invalid_payment_method',
      };
    },
    async refund({ amountCents }) {
      return { ok: true, providerRef: `test_re_${randomToken(12)}`, amountCents };
    },
  },
};

export function paymentProvider() {
  return providers[config.booking.paymentProvider];
}

export const DECLINE_MESSAGES = {
  card_declined: 'Your card was declined. Please use a different payment method.',
  insufficient_funds: 'Your card has insufficient funds. Please use a different payment method.',
  invalid_payment_method: 'The payment method is invalid. Please try again.',
};
