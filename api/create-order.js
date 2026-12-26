// Creates a Razorpay order on the server.
// The secret key is read only from Vercel's environment variables and never reaches the browser.
// The amount is added up here from lib/catalog.js, so a shopper cannot change the price in their browser.
import { CATALOG } from '../lib/catalog.js';

const MAX_LINES = 30;
const MAX_QTY = 50;
// Delivery: ₹60 up to 1 kg, then ₹40 for each extra kg. Pickup in Surat is free.
const grams = (wt) => (String(wt).match(/\d+(?:\.\d+)?\s*(?:kg|g)/gi) || [])
  .reduce((s, m) => s + (/kg/i.test(m) ? parseFloat(m) * 1000 : parseFloat(m)), 0);
const shippingFee = (g, pickup) => (pickup || !g ? 0 : 60 + 40 * Math.max(0, Math.ceil((g - 1000) / 1000)));
const clip = (v, n) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    return res.status(503).json({ error: 'Online payment is not set up yet' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const items = Array.isArray(body?.items) ? body.items : [];
  if (!items.length || items.length > MAX_LINES) {
    return res.status(400).json({ error: 'Your cart is empty or too large' });
  }

  let totalRupees = 0;
  let totalGrams = 0;
  const lines = [];
  for (const it of items) {
    const product = Object.prototype.hasOwnProperty.call(CATALOG, it?.id) ? CATALOG[it.id] : null;
    const qty = Number(it?.qty);
    if (!product || !Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) {
      return res.status(400).json({ error: 'Something in your cart is not available' });
    }
    totalRupees += product.price * qty;
    totalGrams += grams(product.wt) * qty;
    lines.push(`${product.name} ${product.wt} x${qty}`);
  }

  const pickup = body?.customer?.ship === 'Pickup in Surat';
  // TEST: coriander-only orders ship free (temporary, for checking payments)
  const testOnly = lines.length > 0 && items.every((it) => it.id === 'dhaniya');
  const delivery = testOnly ? 0 : shippingFee(totalGrams, pickup);
  totalRupees += delivery;
  lines.push(`Delivery ${delivery ? 'Rs ' + delivery : 'free (pickup)'}`);

  const now = new Date();
  const ymd = now.toISOString().slice(2, 10).replace(/-/g, '');
  const receipt = `12F-${ymd}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const c = body?.customer || {};
  const notes = {
    items: clip(lines.join('; '), 250),
    name: clip(c.name, 80),
    phone: clip(c.phone, 20),
    city: clip(c.city, 60),
    state: clip(c.state, 40),
    pincode: clip(c.pin, 10),
    delivery: clip(c.ship, 40),
  };

  try {
    const rz = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64'),
      },
      body: JSON.stringify({ amount: totalRupees * 100, currency: 'INR', receipt, notes }),
    });
    const data = await rz.json().catch(() => ({}));
    if (!rz.ok || !data.id) {
      // Log only Razorpay's message, never the keys.
      console.error('Razorpay order failed', rz.status, data?.error?.description);
      return res.status(502).json({ error: 'Could not start the payment' });
    }
    // The key id is Razorpay's public key, meant for the checkout window. The secret stays here.
    return res.status(200).json({
      order_id: data.id,
      amount: data.amount,
      currency: data.currency,
      receipt,
      key_id: keyId,
    });
  } catch (err) {
    console.error('Razorpay order error', err?.message);
    return res.status(502).json({ error: 'Could not start the payment' });
  }
}
