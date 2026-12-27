export interface Faq { q: string; a: string }
export interface FaqGroup { id: string; title: string; emoji: string; items: Faq[] }

/** Plain-language help content. Kept in code so it works offline and is versioned with the product. */
export const FAQ_GROUPS: FaqGroup[] = [
  {
    id: "orders",
    title: "Orders & delivery",
    emoji: "🛵",
    items: [
      { q: "How do I track my order?", a: "Open Orders and tap your active order. You'll see a live map, the delivery partner, and a step-by-step timeline. If the ETA changes we tell you why — for example “Traffic delay +5 min”." },
      { q: "Can I cancel an order?", a: "Yes — until the restaurant starts preparing your food (while the order is Placed or Accepted). Open the order and tap Cancel order. Once it is being prepared or is on its way it can't be cancelled from the app; contact support if something is wrong." },
      { q: "What is the delivery OTP?", a: "Each order has a 4-digit code shown on the order page. Share it with the delivery partner only when the food is in your hands. It confirms delivery and protects you from mix-ups." },
      { q: "My order is late. What should I do?", a: "Check the tracking page first — delays and their reasons appear there. If the order is far past its ETA, open a ticket from the order page and choose “Late delivery”." },
      { q: "Something is missing or wrong in my order.", a: "Open the order after it's delivered and use “Report a problem / Request refund”. Add a short description and we'll review it, usually within a few hours." },
      { q: "Why can't I see a restaurant near me?", a: "Restaurants only appear if they deliver to your pin and are open. Check your delivery location at the top of the page. Closed restaurants can still be browsed but not ordered from." },
    ],
  },
  {
    id: "payments",
    title: "Payments, refunds & wallet",
    emoji: "💳",
    items: [
      { q: "Which payment methods can I use?", a: "UPI, credit/debit cards, net banking, your Chaska wallet and cash on delivery (up to ₹5,000). Online payments are handled by our payment gateway — Chaska never sees or stores your full card number or CVV." },
      { q: "I paid but my order wasn't placed.", a: "Orders waiting for payment are held for a short time. If money was debited, the gateway confirms it to us within minutes and the order is placed automatically. If it doesn't, open a ticket with “Payment issue” — failed or duplicate charges are refunded to the original method." },
      { q: "How do refunds work?", a: "Approved refunds go to your original payment method (typically 5–7 working days) or, if you prefer, instantly to your Chaska wallet. Track every refund under Payments & wallet." },
      { q: "What is the total payable?", a: "The price you see before you pay is the price you pay: food, delivery, packaging, platform fee and taxes are all itemised. Offers and coupons are applied and re-checked by our servers at checkout." },
      { q: "How do I add money to my wallet?", a: "Go to Payments & wallet, choose an amount (₹50–₹10,000) and pay through the gateway. The balance is credited only after the payment is confirmed." },
    ],
  },
  {
    id: "offers",
    title: "Offers, coupons & FoodCoins",
    emoji: "🎟️",
    items: [
      { q: "Why isn't my coupon working?", a: "Every offer shows its eligibility openly: minimum order, restaurant, validity and usage limits. On the cart page, ineligible offers explain exactly why (for example “Add ₹60 more to unlock”)." },
      { q: "Can I combine an offer and a coupon?", a: "The best applicable restaurant offer is applied automatically. A coupon can be added on top unless its terms say otherwise. Your cart shows the final saving before you pay." },
      { q: "How do FoodCoins work?", a: "You earn coins on delivered orders, reviews, group orders and referrals. 1 coin is worth ₹0.5 and you choose when to use them at checkout or swap them for reward coupons on the FoodCoins page." },
      { q: "What is the Food Passport?", a: "A personal taste story: cuisines you've explored, favourite dishes, your level and challenges that earn bonus FoodCoins. It's built from your own orders and you can clear your history in Settings." },
    ],
  },
  {
    id: "features",
    title: "Group orders, Budget Mode & AI",
    emoji: "✨",
    items: [
      { q: "How does a group order work?", a: "Start one from a restaurant, share the invite link, and everyone adds their own dishes. The organiser closes ordering and places one delivery. Delivery fees, taxes and discounts are split in proportion to what each person ordered — and you can either pay for everyone or have each person pay their own share." },
      { q: "What is Budget Mode?", a: "Tell us how much you want to spend and how many people you're feeding. Chaska builds meal options whose total payable — including delivery and taxes — fits your budget, so there are no surprises at checkout." },
      { q: "Can I trust Chaska AI with allergies?", a: "Use it as a helper, not a guarantee. Allergen details are declared by restaurants and may be incomplete. Always verify ingredients with the restaurant before ordering, and never rely on Chaska AI for medical advice." },
      { q: "How is my data used for recommendations?", a: "Only your orders, favourites, searches and saved preferences — and only if Personalised recommendations is on in Settings. You can switch it off or clear your history at any time." },
    ],
  },
  {
    id: "account",
    title: "Account & safety",
    emoji: "🔐",
    items: [
      { q: "How do I change my password or details?", a: "Profile lets you update your name and mobile number. Settings has password, notification and privacy controls." },
      { q: "Is my information safe?", a: "Passwords are hashed, sessions are signed and expire, payment details never touch our servers, and sensitive documents (like partner KYC) are stored privately. See the Privacy section below." },
      { q: "How do I delete or deactivate my account?", a: "Settings → Deactivate account. Active orders must be completed first. Contact support if you'd like your data removed entirely." },
      { q: "I feel unsafe during a delivery.", a: "If you are in danger contact local emergency services first (112 in India). Then open a ticket with “Delivery partner issue” so we can act on it right away." },
    ],
  },
];

export interface Policy { id: string; title: string; paras: string[] }
export const POLICIES: Policy[] = [
  {
    id: "terms",
    title: "Terms of use",
    paras: [
      "Chaska connects you with independent restaurants and delivery partners. By placing an order you agree to pay the total shown at checkout and to provide accurate delivery details.",
      "Restaurants set their own menus, prices and preparation times. Chaska may cancel or refund an order when an item is unavailable, a restaurant closes, or a payment can't be confirmed.",
      "You are responsible for keeping your login and delivery OTP private. We may suspend accounts that misuse offers, abuse partners or attempt fraud.",
    ],
  },
  {
    id: "refunds",
    title: "Cancellation & refund policy",
    paras: [
      "You can cancel an order until the restaurant starts preparing it, and you'll get a full refund of anything you paid. After that, the food is already being made, so cancellation isn't available in the app.",
      "If an order is delivered incorrect, incomplete, unsafe or very late, request a refund from the order page. Requests are reviewed by our support team; approved amounts go to your original payment method or your Chaska wallet.",
      "Refunds to the original method depend on your bank or UPI app and usually take 5–7 working days. Wallet refunds are instant.",
    ],
  },
  {
    id: "privacy",
    title: "Privacy",
    paras: [
      "We collect what we need to deliver your order: your name, phone number, delivery addresses, order history and preferences. Card and UPI credentials are entered only in the payment gateway's secure window.",
      "Your phone number is shared with the delivery partner only while an order is active. Restaurants see the details needed to prepare and hand over your order.",
      "You can update or clear personalisation data at any time in Settings, and deactivate your account there too. Partner KYC documents are stored privately and are visible only to authorised administrators.",
    ],
  },
  {
    id: "safety",
    title: "Food safety & allergens",
    paras: [
      "Allergen and ingredient information is provided by restaurants and may be incomplete or change without notice. Always verify ingredients with the restaurant if you have an allergy, intolerance or medical dietary requirement.",
      "Chaska AI suggests meals based on what restaurants declare. It does not provide medical advice and cannot guarantee any dish is safe for you.",
    ],
  },
];
