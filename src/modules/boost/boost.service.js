const crypto = require("crypto");
const Boost = require("./boost.model");
const Video = require("../video/video.model");
const { BOOST_TIERS } = require("./boost.constants");
const videoService = require("../video/video.service");
const cashfreeService = require("../payment/cashfree.service");
const ApiError = require("../../utils/ApiError");

                                                                          
const activateBoost = async (boost) => {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + boost.durationHours * 3600 * 1000);
  boost.status = "active";
  boost.startedAt = now;
  boost.expiresAt = expiresAt;
  await boost.save();

  await Video.findByIdAndUpdate(boost.videoId, {
    isBoosted: true,
    boostedUntil: expiresAt,
  });

                                                              
  await videoService.invalidateFeedCache().catch(() => {});
  return boost;
};

                                                                              
                                                                              
                                      
const createOrder = async (founderId, { videoId, tier }) => {
  const tierDef = BOOST_TIERS[tier];
  if (!tierDef) throw new ApiError(400, "Invalid boost tier");

  const video = await Video.findById(videoId);
  if (!video) throw new ApiError(404, "Pitch not found");
  if (video.founderId.toString() !== founderId.toString()) {
    throw new ApiError(403, "You can only boost your own pitch");
  }
  if (video.status !== "active") {
    throw new ApiError(400, "Only active pitches can be boosted");
  }

  const now = new Date();

                                                                  
  if (video.isBoosted && video.boostedUntil && video.boostedUntil > now) {
    throw new ApiError(400, "This pitch is already boosted");
  }

                                                      
                                                                       
                                                                        
                                                                 
  const existingActiveBoost = await Boost.findOne({
    videoId,
    founderId,
    status: "active",
    expiresAt: { $gt: now },
  });
  if (existingActiveBoost) {
    throw new ApiError(400, "This pitch is already boosted");
  }

  const boost = await Boost.create({
    founderId,
    videoId,
    tier: tierDef.id,
    amount: tierDef.price,
    durationHours: tierDef.durationHours,
    status: "pending",
                                                                          
                                                                         
  });

  const orderId = `boost_${boost._id.toString().slice(-6)}_${Date.now().toString(36)}`;
  const cfOrder = await cashfreeService.createOrder({
    orderId,
    orderAmount: tierDef.price,
    orderCurrency: "INR",
    customerDetails: {
      customerId: founderId.toString(),
      customerName: "Founder",
      customerEmail: "founder@expglo.com",
      customerPhone: "9999999999",
    },
    orderNote: `Pitch Boost: ${tierDef.name}`,
  });

  boost.orderId = cfOrder.order_id;
  boost.razorpayOrderId = cfOrder.order_id;
  boost.paymentSessionId = cfOrder.payment_session_id;
  await boost.save();

  return {
    boost,
    orderId: cfOrder.order_id,
    paymentSessionId: cfOrder.payment_session_id,
    environment: cfOrder.environment,
    order: {
      id: cfOrder.order_id,
      amount: Math.round(tierDef.price * 100),
      currency: "INR",
      paymentSessionId: cfOrder.payment_session_id,
      environment: cfOrder.environment,
    },
  };
};

const verifyPayment = async (payload = {}) => {
  const {
    boostId,
    orderId,
    paymentId,
    razorpayOrderId,
    razorpayPaymentId,
  } = payload;

  const boost = await Boost.findById(boostId);
  if (!boost) throw new ApiError(404, "Boost not found");

  const effectiveOrderId = orderId || razorpayOrderId || boost.orderId || boost.razorpayOrderId;
  const effectivePaymentId = paymentId || razorpayPaymentId;

  if (boost.status === "active") {
    return boost;
  }

  const cfVerify = await cashfreeService.verifyPayment(effectiveOrderId);
  if (!cfVerify || !cfVerify.isPaid) {
    boost.status = "failed";
    await boost.save();
    throw new ApiError(400, "Cashfree payment verification failed for pitch boost");
  }

  boost.cfPaymentId = effectivePaymentId || cfVerify.paymentId || `cf_boost_${Date.now()}`;
  boost.razorpayPaymentId = boost.cfPaymentId;
  await activateBoost(boost);
  return boost;
};

                                                                  
const getMyBoosts = async (founderId) => {
  await expireStale(founderId);
  return Boost.find({ founderId })
    .sort({ status: 1, createdAt: -1 })
    .populate("videoId", "title thumbnailUrl status")
    .lean();
};

                                                                      
const getActiveBoosts = async (founderId) => {
  await expireStale(founderId);
  const q = { status: "active", expiresAt: { $gt: new Date() } };
  if (founderId) q.founderId = founderId;
  return Boost.find(q).lean();
};

                                                                   
const expireStale = async (founderId) => {
  const now = new Date();
  const q = { status: "active", expiresAt: { $lte: now } };
  if (founderId) q.founderId = founderId;
  const stale = await Boost.find(q);
  for (const b of stale) {
    b.status = "expired";
    await b.save();
    await Video.findByIdAndUpdate(b.videoId, {
      isBoosted: false,
      $unset: { boostedUntil: 1 },
    });
  }
  if (stale.length) await videoService.invalidateFeedCache().catch(() => {});
};

                                                                    
                        
                                                                    
                                                                    
                                                                 
                                                   
  
                                                                       
                                                      
                                                                   
const recordShownTo = async (boostId, investorId) => {
  await Boost.findByIdAndUpdate(boostId, {
    $addToSet: { shownTo: investorId },
  });
};

                                                                    
                                  
                                                                    
                                                                        
                                                                      
                                                                        
                                                                  
               
  
                                  
const getActiveBoostedForFeed = async (investorId) => {
  const now = new Date();
  const boosts = await Boost.find({
    status: "active",
    expiresAt: { $gt: now },
    shownTo: { $ne: investorId },
  })
    .select("_id videoId")
    .lean();

  return boosts.map((b) => ({
    boostId: b._id,
    videoId: b.videoId,
  }));
};

                                                                    
                                            
                                                                    
                                              
                                           
                                                  
                                                                             
                                        
                                              
  
                                                         
const getDiagnostics = async (investorId) => {
  if (process.env.NODE_ENV === "production") {
    throw new ApiError(403, "Diagnostics endpoint is disabled in production");
  }

  const now = new Date();
  const investor = await User.findById(investorId).select("name role preferredIndustries").lean();
  if (!investor) throw new ApiError(404, "Investor user not found");

  const { preferredIndustries = [], ...baseQuery } = await videoService.buildFeedQuery(investorId);
  const eligiblePitches = await Video.find(baseQuery).select("_id title isBoosted boostedUntil industry founderId").lean();

  const activeBoosts = await Boost.find({
    status: "active",
    expiresAt: { $gt: now },
  }).populate("videoId", "title isBoosted boostedUntil").lean();

  const boostedAfterShownToFilter = activeBoosts.filter(
    (b) => !b.shownTo || !b.shownTo.some((id) => id.toString() === investorId.toString())
  );

  const finalFeedResult = await videoService.getFeed(investorId, { limit: 10 });
  const finalFeed = (finalFeedResult.videos || []).map((v) => ({
    _id: v._id,
    title: v.title,
    isBoosted: v.isBoosted,
    boostedUntil: v.boostedUntil,
    effectiveIsBoosted: Boolean(v.isBoosted && v.boostedUntil && new Date(v.boostedUntil) > now),
  }));

  const shownToState = activeBoosts.map((b) => ({
    boostId: b._id,
    videoId: b.videoId?._id || b.videoId,
    pitchTitle: b.videoId?.title || "",
    shownToCount: (b.shownTo || []).length,
    hasBeenShownToThisInvestor: Boolean(
      b.shownTo && b.shownTo.some((id) => id.toString() === investorId.toString())
    ),
  }));

  return {
    investor: {
      id: investor._id,
      name: investor.name,
      role: investor.role,
    },
    eligiblePitchesCount: eligiblePitches.length,
    eligiblePitches: eligiblePitches.map((p) => ({ _id: p._id, title: p.title })),
    activeBoostedPitchesCount: activeBoosts.length,
    activeBoostedPitches: activeBoosts.map((b) => ({
      boostId: b._id,
      videoId: b.videoId?._id || b.videoId,
      title: b.videoId?.title,
      expiresAt: b.expiresAt,
    })),
    boostedAfterShownToFilterCount: boostedAfterShownToFilter.length,
    boostedAfterShownToFilter: boostedAfterShownToFilter.map((b) => ({
      boostId: b._id,
      videoId: b.videoId?._id || b.videoId,
      title: b.videoId?.title,
    })),
    finalFeed,
    shownToState,
  };
};

module.exports = {
  createOrder,
  verifyPayment,
  getMyBoosts,
  getActiveBoosts,
                                                                     
  recordShownTo,
  getActiveBoostedForFeed,
                                    
  getDiagnostics,
                                                                             
  expireStale,
};

