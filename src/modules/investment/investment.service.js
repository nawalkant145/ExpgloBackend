const crypto = require("crypto");
const Investment = require("./investment.model");
const Video = require("../video/video.model");
const User = require("../user/user.model");
const cashfreeService = require("../payment/cashfree.service");
const ApiError = require("../../utils/ApiError");

const expressInterest = async (
  investorId,
  { videoId, founderId, amount, equity, terms },
) => {
  if (!videoId && !founderId) {
    throw new ApiError(400, "videoId or founderId required");
  }
  let video = null;
  let resolvedFounderId = founderId;
  if (videoId) {
    video = await Video.findById(videoId);
    if (!video) throw new ApiError(404, "Pitch not found");
    resolvedFounderId = video.founderId;
  }
  const investor = await User.findById(investorId);
  const founder = await User.findById(resolvedFounderId);
  if (!founder) throw new ApiError(404, "Founder not found");
  const isPhoneVerified = (u) => !!(u?.phoneVerified || u?.isPhoneVerified || (u?.verificationLevel || 0) >= 1);
  if (!isPhoneVerified(investor)) {
    throw new ApiError(403, "Verify your phone before expressing interest");
  }

                                                                                           
  let isNewInvestment = false;
  let inv = await Investment.findOne({
    founderId: resolvedFounderId,
    investorId,
    videoId: videoId || null,
  });

  if (inv) {
    // Investment already exists — update fields only
    if (inv.status === "paid" || inv.stage === "completed") {
      throw new ApiError(409, "You have already invested in this startup.", {
        investmentId: inv._id.toString(),
        alreadyPaid: true,
      });
    }

    // Update fields if provided
    if (amount !== undefined) inv.amount = amount;
    if (equity !== undefined) inv.equity = equity;
    if (terms !== undefined) inv.terms = terms;
    await inv.save();
  } else {
    // Brand-new investment record
    isNewInvestment = true;
    try {
      inv = await Investment.create({
        founderId: resolvedFounderId,
        investorId,
        videoId: videoId || undefined,
        amount: amount || 0,
        equity: equity || 0,
        terms: terms || "",
        stage: "interested",
        status: "pending",
      });
    } catch (err) {
      if (err.code === 11000 || err.name === "MongoServerError") {
        inv = await Investment.findOne({
          founderId: resolvedFounderId,
          investorId,
          videoId: videoId || null,
        });
        if (inv?.status === "paid") {
          throw new ApiError(409, "You have already invested in this startup.", {
            investmentId: inv._id.toString(),
            alreadyPaid: true,
          });
        }
        if (inv) {
          if (amount !== undefined) inv.amount = amount;
          if (equity !== undefined) inv.equity = equity;
          if (terms !== undefined) inv.terms = terms;
          await inv.save();
        } else {
          throw new ApiError(409, "An investment already exists for this startup.");
        }
      } else {
        throw err;
      }
    }
  }

  console.log("[EXPRESS_INTEREST_RUNTIME]", {
    investmentId: inv._id.toString(),
    founderId: resolvedFounderId.toString(),
    investorId: investorId.toString(),
    videoId: (videoId || "").toString(),
    status: inv.status,
    stage: inv.stage,
    amount: inv.amount,
    equity: inv.equity,
    createdAt: inv.createdAt,
    updatedAt: inv.updatedAt,
  });

  const freshInv = await Investment.findById(inv._id);
  console.log("[INVESTMENT_DB_RUNTIME]", {
    _id: freshInv?._id?.toString(),
    founderId: freshInv?.founderId?.toString(),
    investorId: freshInv?.investorId?.toString(),
    videoId: freshInv?.videoId?.toString(),
    status: freshInv?.status,
    stage: freshInv?.stage,
    amount: freshInv?.amount,
    equity: freshInv?.equity,
  });


  // Send notification to Founder and confirmation to Investor for brand-new interest expressions
  if (isNewInvestment) {
    try {
      const notif = require("../notification/notification.service");
      const video = videoId ? await Video.findById(videoId).select("title") : null;
      const pitchTitle = video?.title || "a pitch";

      await notif.send(resolvedFounderId, {
        type: "investment",
        title: "New Investment Interest",
        body: `${investor.name || "An investor"} is interested in investing ₹${Number(
          inv.amount || 0,
        ).toLocaleString("en-IN")} in your startup.`,
        data: {
          investmentId: inv._id.toString(),
          investorId: investorId.toString(),
          videoId: (videoId || "").toString(),
          status: "interested",
          investorName: investor?.name,
          amount: inv.amount,
          equity: inv.equity,
        },
      });

      await notif.send(investorId, {
        type: "investment",
        title: "Investment Interest Sent",
        body: `Your interest to invest ₹${Number(inv.amount || 0).toLocaleString("en-IN")} in ${pitchTitle} has been sent to the founder.`,
        data: {
          investmentId: inv._id.toString(),
          founderId: resolvedFounderId.toString(),
          videoId: (videoId || "").toString(),
          status: "interested",
          amount: inv.amount,
          equity: inv.equity,
        },
      }).catch(() => {});

      console.log("[INTEREST_NOTIFICATION_SENT]", {
        to: resolvedFounderId.toString(),
        investmentId: inv._id.toString(),
        investorName: investor?.name,
      });
    } catch (notifErr) {
      console.error("Error creating interest notification:", notifErr);
    }
  } else {
    console.log("[INTEREST_NOTIFICATION_SKIPPED] Investment already existed, no duplicate notification.");
  }

  return inv;
};

const updateStage = async (investmentId, userId, stage) => {
  if (!["interested", "negotiating", "agreed", "completed"].includes(stage)) {
    throw new ApiError(400, "Invalid stage");
  }
  const inv = await Investment.findById(investmentId);
  if (!inv) throw new ApiError(404, "Investment not found");
  const isParticipant =
    inv.founderId.toString() === userId.toString() ||
    inv.investorId.toString() === userId.toString();
  if (!isParticipant) throw new ApiError(403, "Not a participant");
  const oldStage = inv.stage;
  inv.stage = stage;
  await inv.save();

                           
  if (oldStage !== stage) {
    try {
      const notif = require("../notification/notification.service");
      const otherId =
        inv.founderId.toString() === userId.toString()
          ? inv.investorId
          : inv.founderId;
      notif
        .send(otherId, {
          type: "investment",
          title: `Deal stage updated: ${stage}`,
          body: `Investment moved from ${oldStage} to ${stage}`,
          data: { investmentId: inv._id.toString(), stage },
        })
        .catch(() => {});
    } catch {}
  }
  return inv;
};

const createPaymentOrder = async (investmentId, userId) => {
  let inv = await Investment.findById(investmentId);
  if (!inv) {
    inv = await Investment.findOne({ videoId: investmentId, investorId: userId });
  }
  if (!inv) throw new ApiError(404, "Investment record not found");
  if (inv.investorId.toString() !== userId.toString()) {
    throw new ApiError(403, "Only investor can pay");
  }
  if (inv.isFrozen) {
    throw new ApiError(403, "This deal is frozen by admin and cannot proceed");
  }
  if (inv.stage === "interested") {
    inv.stage = "agreed";
    await inv.save();
  }
  if (inv.status === "paid") {
    throw new ApiError(400, "Already paid");
  }
  if (!inv.amount || inv.amount <= 0) {
    throw new ApiError(400, "Investment amount must be set");
  }

  // Determine amount in Rupees safely (Cashfree expects Rupees)
  let amountInRupees;
  if (inv.amount > 100000 && Number.isInteger(inv.amount)) {
    amountInRupees = inv.amount / 100;
  } else {
    amountInRupees = Number(inv.amount);
  }

  const user = await User.findById(userId);
  const orderId = `inv_${inv._id.toString().slice(-6)}_${Date.now().toString(36)}`;
  const cfOrder = await cashfreeService.createOrder({
    orderId,
    orderAmount: amountInRupees,
    orderCurrency: "INR",
    customerDetails: {
      customerId: userId.toString(),
      customerName: user?.fullName || user?.name || "Investor",
      customerEmail: user?.email || "investor@expglo.com",
      customerPhone: user?.phone || user?.phoneNumber || "9999999999",
    },
    orderNote: `Startup Investment: ${inv._id}`,
  });

  inv.orderId = cfOrder.order_id;
  inv.razorpayOrderId = cfOrder.order_id;
  inv.paymentSessionId = cfOrder.payment_session_id;
  await inv.save();

  return {
    investment: inv,
    orderId: cfOrder.order_id,
    paymentSessionId: cfOrder.payment_session_id,
    environment: cfOrder.environment,
    order: {
      id: cfOrder.order_id,
      amount: Math.round(amountInRupees * 100),
      currency: "INR",
      paymentSessionId: cfOrder.payment_session_id,
      environment: cfOrder.environment,
    },
  };
};

                                                             
const verifyPayment = async (payload = {}) => {
  const {
    investmentId,
    orderId,
    paymentId,
    razorpayOrderId,
    razorpayPaymentId,
  } = payload;

  let inv = await Investment.findById(investmentId);
  const effectiveOrderId = orderId || razorpayOrderId;
  if (!inv && effectiveOrderId) {
    inv = await Investment.findOne({
      $or: [{ orderId: effectiveOrderId }, { razorpayOrderId: effectiveOrderId }],
    });
  }
  if (!inv) throw new ApiError(404, "Investment not found");

  const effectivePaymentId = paymentId || razorpayPaymentId;

  if (inv.status === "paid") {
    return inv;
  }

  const cfVerify = await cashfreeService.verifyPayment(effectiveOrderId || inv.orderId || inv.razorpayOrderId);
  if (!cfVerify || !cfVerify.isPaid) {
    inv.status = "failed";
    await inv.save();
    throw new ApiError(400, "Cashfree payment verification failed for investment");
  }

  const confirmedPaymentId = effectivePaymentId || cfVerify.paymentId || `cf_inv_${Date.now()}`;

  const updated = await Investment.findOneAndUpdate(
    { _id: inv._id, status: { $ne: "paid" } },
    {
      orderId: effectiveOrderId || inv.orderId,
      cfPaymentId: confirmedPaymentId,
      razorpayOrderId: effectiveOrderId || inv.razorpayOrderId,
      razorpayPaymentId: confirmedPaymentId,
      status: "paid",
      stage: "completed",
      paidAt: new Date(),
    },
    { new: true },
  );

  const finalInv = updated || inv;

  console.log("[PAYMENT_VERIFIED]", {
    investmentId: finalInv._id.toString(),
    founderId: finalInv.founderId.toString(),
    investorId: finalInv.investorId.toString(),
    status: finalInv.status,
    stage: finalInv.stage,
  });

                                 
  await User.findByIdAndUpdate(finalInv.investorId, {
    $inc: { totalInvested: finalInv.amount },
  });

                                           
  try {
    const Notification = require("../notification/notification.model");
    const notif = require("../notification/notification.service");
    const investor = await User.findById(finalInv.investorId).select("name avatar");
    const founder = await User.findById(finalInv.founderId).select("name avatar");

                                                                         
    const existingNotif = await Notification.findOne({
      userId: finalInv.founderId,
      type: "investment",
      "data.investmentId": finalInv._id.toString(),
      "data.status": "paid",
    });

    console.log("[NOTIFICATION_CHECK]", {
      existingPaidNotification: !!existingNotif,
    });

    if (!existingNotif) {
      const createdNotif = await notif.send(finalInv.founderId, {
        type: "investment",
        title: "New Investment Received",
        body: `${investor?.name || "An investor"} has successfully invested ₹${finalInv.amount.toLocaleString(
          "en-IN",
        )} in your startup.`,
        data: {
          investmentId: finalInv._id.toString(),
          investorId: finalInv.investorId.toString(),
          investorName: investor?.name,
          investorAvatar: investor?.avatar,
          amount: finalInv.amount,
          equity: finalInv.equity,
          instrument: "Equity",
          round: "Series A",
          status: "paid",
          stage: "completed",
          transactionId: finalInv.razorpayPaymentId || `INVST-${finalInv._id.toString().slice(-6).toUpperCase()}`,
          razorpayOrderId: finalInv.razorpayOrderId,
          razorpayPaymentId: finalInv.razorpayPaymentId,
          paidAt: finalInv.paidAt || new Date(),
        },
      });

      console.log("[NOTIFICATION_CREATED]", {
        notificationId: createdNotif?._id?.toString(),
        founderId: finalInv.founderId.toString(),
        investmentId: finalInv._id.toString(),
      });
    }

                           
    notif
      .send(finalInv.investorId, {
        type: "investment",
        title: "Payment successful",
        body: `Investment of ₹${finalInv.amount.toLocaleString("en-IN")} to ${
          founder?.name || "founder"
        } completed`,
        data: { investmentId: finalInv._id.toString() },
      })
      .catch(() => {});
  } catch (err) {
    console.error("Error creating notification during payment verification:", err);
  }

  return finalInv;
};

                                                   
                                                       
const handleWebhook = async (rawBody, signatureHeader) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    throw new ApiError(500, "Razorpay webhook secret not configured");
  }
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  if (expected !== signatureHeader) {
    throw new ApiError(400, "Invalid webhook signature");
  }

  const payload = JSON.parse(rawBody.toString());
  const event = payload.event;

  if (event === "payment.captured" || event === "order.paid") {
    const payment = payload.payload?.payment?.entity;
    const order = payload.payload?.order?.entity;
    if (!payment) return { ok: true, ignored: true };

    const orderId = payment.order_id;
    const paymentId = payment.id;
    const inv = await Investment.findOne({ razorpayOrderId: orderId });
    if (!inv) return { ok: true, missing: true };

    if (inv.status !== "paid") {
      const updated = await Investment.findOneAndUpdate(
        { _id: inv._id, status: { $ne: "paid" } },
        {
          razorpayPaymentId: paymentId,
          status: "paid",
          stage: "completed",
          paidAt: new Date(),
        },
        { new: true },
      );
      if (updated) {
        await User.findByIdAndUpdate(inv.investorId, {
          $inc: { totalInvested: inv.amount },
        });

                                                         
        try {
          const notif = require("../notification/notification.service");
          const investor = await User.findById(inv.investorId).select("name avatar");
          const founder = await User.findById(inv.founderId).select("name avatar");

          notif.send(inv.founderId, {
            type: "investment",
            title: "New Investment Received",
            body: `${investor?.name || "An investor"} has successfully invested ₹${inv.amount.toLocaleString(
              "en-IN",
            )} in your startup.`,
            data: {
              investmentId: inv._id.toString(),
              investorName: investor?.name,
              investorAvatar: investor?.avatar,
              amount: inv.amount,
              equity: inv.equity,
              instrument: "Equity",
              round: "Series A",
              status: "paid",
              stage: "completed",
              transactionId: paymentId || `INVST-${inv._id.toString().slice(-6).toUpperCase()}`,
            },
          }).catch(() => {});

          notif.send(inv.investorId, {
            type: "investment",
            title: "Payment successful",
            body: `Investment of ₹${inv.amount.toLocaleString("en-IN")} to ${
              founder?.name || "founder"
            } completed`,
            data: { investmentId: inv._id.toString() },
          }).catch(() => {});
        } catch {}
      }
    }
  }

  if (event === "payment.failed") {
    const payment = payload.payload?.payment?.entity;
    if (payment?.order_id) {
      await Investment.updateOne(
        { razorpayOrderId: payment.order_id, status: { $ne: "paid" } },
        { status: "failed" },
      );
    }
  }

  return { ok: true, event };
};

const myDeals = async (userId) => {
  return Investment.find({
    $or: [{ founderId: userId }, { investorId: userId }],
  })
    .sort({ updatedAt: -1 })
    .populate("founderId", "name avatar companyName email isVerified verificationLevel")
    .populate("investorId", "name avatar email phone location isVerified verificationLevel bio")
    .populate("videoId", "title thumbnailUrl coverUrl askAmount equityOffered fundingStage industry");
};

const getById = async (id, userId) => {
  const inv = await Investment.findById(id)
    .populate("founderId", "name avatar companyName email isVerified verificationLevel")
    .populate("investorId", "name avatar email phone location isVerified verificationLevel bio")
    .populate("videoId", "title thumbnailUrl coverUrl askAmount equityOffered fundingStage industry");
  if (!inv) throw new ApiError(404, "Investment not found");
  const isParticipant =
    inv.founderId._id.toString() === userId.toString() ||
    inv.investorId._id.toString() === userId.toString();
  if (!isParticipant) throw new ApiError(403, "Not a participant");
  return inv;
};

module.exports = {
  expressInterest,
  updateStage,
  createPaymentOrder,
  verifyPayment,
  handleWebhook,
  myDeals,
  getById,
};
