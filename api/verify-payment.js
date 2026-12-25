// Checks Razorpay's signature on the server, so a fake "payment done" message from a browser is rejected.
import crypto from 'node:crypto';

const ID = /^[A-Za-z0-9_]{6,64}$/;
const HEX = /^[a-f0-9]{64}$/;

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ verified: false });
  }

  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keySecret) return res.status(503).json({ verified: false });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const orderId = body?.razorpay_order_id;
  const paymentId = body?.razorpay_payment_id;
  const signature = body?.razorpay_signature;
  if (!ID.test(orderId || '') || !ID.test(paymentId || '') || !HEX.test(signature || '')) {
    return res.status(400).json({ verified: false });
  }

  const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  const ok = crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature, 'hex'));
  if (!ok) return res.status(400).json({ verified: false });

  return res.status(200).json({ verified: true, payment_id: paymentId, order_id: orderId });
}
