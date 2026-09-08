                                                        
                                                               
const FOUNDER_PLANS = {
  launchpad: {
    id: "launchpad",
    name: "Founder Launchpad",
    price: 0,
    durationDays: 30,
    tagline: "Early-stage startups testing pitch visibility and platform features.",
    limits: { investorContacts: 3, pitchRequests: 0 },
    badge: "standard",
  },
  growth: {
    id: "growth",
    name: "Founder Growth",
    price: 999,
    durationDays: 30,
    tagline: "Startups actively executing a fast-paced funding round.",
    limits: { investorContacts: Infinity, pitchRequests: 10 },
    badge: "golden",
  },
  scale: {
    id: "scale",
    name: "Founder Scale",
    price: 1699,
    durationDays: 90,
    tagline: "Growing startups needing extended runway visibility and team access.",
    limits: { investorContacts: Infinity, pitchRequests: 25, teamMembers: 2 },
    badge: "golden_verified",
    highlight: "Best Value",
  },
  elite: {
    id: "elite",
    name: "Founder Elite / Raise",
    price: 1999,
    durationDays: 180,
    tagline: "High-growth startups needing long-term investor exposure and advisory support.",
    limits: { investorContacts: Infinity, pitchRequests: Infinity, conciergeIntros: 3 },
    badge: "elite_crown",
    highlight: "Best Deal",
  },
};

const INVESTOR_PLANS = {
  pro: { id: "investor-pro", name: "Investor Pro", price: 499, durationDays: 30 },
};

const ADDONS = {
  pitch_boost: {
    id: "pitch_boost",
    name: "Pitch Boost",
    price: 499,
    durationDays: 7,
    description: "Featured top placement on Investor Dashboard for 7 days + targeted notifications.",
  },
  cap_table: {
    id: "cap_table",
    name: "Cap Table & Valuation Calculator",
    price: 299,
    isOneTime: true,
    description: "Instant access to automated dilution models, SAFEs/convertible note calculators, and valuation benchmarks.",
  },
};

const PLANS = {
  ...FOUNDER_PLANS,
  ...INVESTOR_PLANS,
  founder: FOUNDER_PLANS.growth,
  investor: INVESTOR_PLANS.pro,
};

const DURATION_DAYS = 30;
const FREE_CHATS_PER_MONTH = 3;

const planForRole = (role, planId = null) => {
  if (role === "founder") {
    if (planId && FOUNDER_PLANS[planId]) return FOUNDER_PLANS[planId];
    return FOUNDER_PLANS.launchpad;
  }
  return INVESTOR_PLANS.pro;
};

module.exports = {
  FOUNDER_PLANS,
  INVESTOR_PLANS,
  ADDONS,
  PLANS,
  DURATION_DAYS,
  FREE_CHATS_PER_MONTH,
  planForRole,
};

