const mongoose = require("mongoose");
const Event = require("./event.model");
const EventRegistration = require("./eventRegistration.model");
const razorpayService = require("../payment/razorpay.service");
const { sendEmail } = require("../../utils/sendEmail");
const { generateEventRegistrationEmailHtml } = require("./eventEmail.template");
const { isValidEmail, isValidPhone, normalizePhone } = require("../auth/auth.validation");
const ApiError = require("../../utils/ApiError");

// Official Event Registration Passes Definition & Server-Authoritative Pricing
const PASS_CONFIG = {
  pitch_performer: {
    id: "pitch_performer",
    title: "Pitch Performer",
    price: 999,
    amountInSubunits: 99900,
    description: "Pitch your startup live to verified investors.",
    benefits: [
      "Live 5-min pitch slot on stage / virtual room",
      "Featured pitch deck distribution to attending investors",
      "Direct 1-on-1 Q&A & instant feedback session",
    ],
    badge: "🔥 MOST POPULAR",
    recommendedFor: "founder",
  },
  attendee: {
    id: "attendee",
    title: "Attendee Pass",
    price: 499,
    amountInSubunits: 49900,
    description: "Attend & network with founders & investors.",
    benefits: [
      "Access to attend all live sessions",
      "General event networking & chat room",
      "Access to event replays & deck archives",
    ],
    badge: "Standard",
    recommendedFor: "all",
  },
  investor: {
    id: "investor",
    title: "Investor Pass",
    price: 1999,
    amountInSubunits: 199900,
    description: "VIP networking lounge & exclusive investor access.",
    benefits: [
      "VIP investor networking lounge & direct founder intros",
      "Early access to pre-event deal book & pitch decks",
      "Direct 1-on-1 private meeting scheduling",
    ],
    badge: "👑 VIP ACCESS",
    recommendedFor: "investor",
  },
};

/**
 * Returns available event registration passes with recommended role highlights
 */
const getPassConfig = (participantType = "") => {
  const normRole = (participantType || "").toLowerCase().trim();
  
  return Object.values(PASS_CONFIG).map((pass) => {
    let isRecommended = false;
    let note = "";

    if (normRole === "founder") {
      if (pass.id === "pitch_performer") isRecommended = true;
      if (pass.id === "investor") note = "Intended for investors. VIP access included.";
    } else if (normRole === "investor") {
      if (pass.id === "investor") isRecommended = true;
      if (pass.id === "pitch_performer") note = "Intended for founders pitching live on stage.";
    }

    return {
      ...pass,
      isRecommended,
      note,
    };
  });
};

/**
 * Creates Razorpay order for Event Registration with backend-enforced price & idempotent registration handling
 */
const createRegistrationOrder = async (eventId, data, user = null) => {
  if (!eventId || !mongoose.Types.ObjectId.isValid(eventId)) {
    throw new ApiError(400, "Invalid event ID format");
  }

  const event = await Event.findOne({
    _id: eventId,
    status: "published",
    isDeleted: { $ne: true },
  });

  if (!event) {
    throw new ApiError(404, "Event not found or unavailable for registration");
  }

  if (event.startDate && new Date(event.startDate) < new Date(Date.now() - 12 * 60 * 60 * 1000)) {
    throw new ApiError(400, "Registration is closed for past events");
  }

  if (event.capacity > 0 && event.registeredCount >= event.capacity) {
    throw new ApiError(400, "Registration for this event is full");
  }

  // Validate personal information
  const fullName = (data.fullName || user?.name || "").trim();
  if (!fullName) {
    throw new ApiError(400, "Full Name is required");
  }

  const rawEmail = (data.email || user?.email || "").trim().toLowerCase();
  if (!rawEmail || !isValidEmail(rawEmail)) {
    throw new ApiError(400, "A valid email address is required");
  }

  const rawPhone = (data.phoneNumber || data.phone || user?.phone || "").trim();
  if (!rawPhone) {
    throw new ApiError(400, "Phone number is required");
  }
  const normalizedPhone = normalizePhone(rawPhone, "IN") || rawPhone;
  if (!isValidPhone(normalizedPhone, "IN")) {
    throw new ApiError(400, "Please enter a valid Indian phone number");
  }

  // Validate Participant Type
  const participantType = (data.participantType || data.registrationType || user?.role || "").toLowerCase().trim();
  if (!["founder", "investor"].includes(participantType)) {
    throw new ApiError(400, "Participant Type must be either Founder or Investor");
  }

  // Validate Selected Pass
  const selectedPassKey = (data.selectedPass || "").toLowerCase().trim();
  const passInfo = PASS_CONFIG[selectedPassKey];
  if (!passInfo) {
    throw new ApiError(
      400,
      "Invalid registration pass selected. Must be pitch_performer, attendee, or investor."
    );
  }

  // Backend determines exact amount — price sent from frontend is never trusted
  const payableAmount = passInfo.price;
  const amountInSubunits = passInfo.amountInSubunits;

  // Build query to find existing registration for this user or email
  const queryConditions = [];
  if (user && user._id) {
    queryConditions.push({ eventId, userId: user._id });
  }
  if (rawEmail) {
    queryConditions.push({ eventId, email: rawEmail });
  }

  let existingReg = await EventRegistration.findOne({
    $or: queryConditions,
  }).sort({ createdAt: -1 });

  // SCENARIO A: Registration already exists AND is paid/confirmed
  if (existingReg && (existingReg.paymentStatus === "paid" || existingReg.registrationStatus === "confirmed")) {
    return {
      alreadyRegistered: true,
      message: "You are already registered for this event.",
      registration: existingReg,
    };
  }

  const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000);

  // SCENARIO B: Registration exists but payment is pending/failed
  if (existingReg) {
    const previousPassKey = (existingReg.selectedPass || "").toLowerCase().trim();
    const previousAmount = existingReg.amount;

    // Check if existing Razorpay order is still valid & recent (within 15 mins) with matching amount & pass
    const isOrderRecent = existingReg.updatedAt && new Date(existingReg.updatedAt) >= fifteenMinsAgo;
    const isSamePassAndAmount = previousPassKey === selectedPassKey && previousAmount === payableAmount;

    // Update registration details with latest form selections
    existingReg.fullName = fullName;
    existingReg.email = rawEmail;
    existingReg.phoneNumber = normalizedPhone;
    existingReg.participantType = participantType;
    existingReg.selectedPass = selectedPassKey;
    existingReg.amount = payableAmount;
    if (user && user._id) existingReg.userId = user._id;

    if (
      existingReg.orderId &&
      existingReg.paymentStatus === "pending" &&
      isSamePassAndAmount &&
      isOrderRecent
    ) {
      await existingReg.save();
      return {
        success: true,
        order: {
          id: existingReg.orderId,
          amount: amountInSubunits,
          currency: existingReg.currency || "INR",
        },
        keyId: process.env.RAZORPAY_KEY_ID || "",
        registrationId: existingReg._id,
        reusedPendingOrder: true,
        event: {
          id: event._id,
          title: event.title,
          startDate: event.startDate,
          location: event.location,
        },
        summary: {
          eventTitle: event.title,
          fullName,
          email: rawEmail,
          phoneNumber: normalizedPhone,
          participantType,
          selectedPass: passInfo.title,
          amount: payableAmount,
        },
      };
    }

    // Create a fresh Razorpay order for this existing registration
    const receipt = `evt_${eventId.toString().slice(-6)}_${Date.now().toString(36)}`;
    const rzpOrder = await razorpayService.createOrder(amountInSubunits, "INR", receipt, {
      eventId: eventId.toString(),
      email: rawEmail,
      selectedPass: selectedPassKey,
      participantType,
    });

    existingReg.orderId = rzpOrder.id;
    existingReg.receipt = receipt;
    existingReg.paymentStatus = "pending";
    existingReg.registrationStatus = "pending";
    existingReg.currency = rzpOrder.currency || "INR";

    await existingReg.save();

    return {
      success: true,
      order: {
        id: rzpOrder.id,
        amount: rzpOrder.amount,
        currency: rzpOrder.currency || "INR",
      },
      keyId: process.env.RAZORPAY_KEY_ID || "",
      registrationId: existingReg._id,
      reusedPendingOrder: false,
      event: {
        id: event._id,
        title: event.title,
        startDate: event.startDate,
        location: event.location,
      },
      summary: {
        eventTitle: event.title,
        fullName,
        email: rawEmail,
        phoneNumber: normalizedPhone,
        participantType,
        selectedPass: passInfo.title,
        amount: payableAmount,
      },
    };
  }

  // SCENARIO C: New Registration (No existing record found)
  const receipt = `evt_${eventId.toString().slice(-6)}_${Date.now().toString(36)}`;
  const rzpOrder = await razorpayService.createOrder(amountInSubunits, "INR", receipt, {
    eventId: eventId.toString(),
    email: rawEmail,
    selectedPass: selectedPassKey,
    participantType,
  });

  let regDoc;
  try {
    regDoc = await EventRegistration.create({
      eventId,
      userId: user?._id || null,
      fullName,
      email: rawEmail,
      phoneNumber: normalizedPhone,
      participantType,
      selectedPass: selectedPassKey,
      amount: payableAmount,
      currency: rzpOrder.currency || "INR",
      orderId: rzpOrder.id,
      receipt,
      paymentStatus: "pending",
      registrationStatus: "pending",
      registeredAt: new Date(),
    });
  } catch (err) {
    // Handle race-condition (MongoDB E11000 duplicate key error on eventId_1_userId_1)
    if (err.code === 11000 || err.message?.includes("E11000") || err.name === "MongoServerError") {
      const concurrentReg = await EventRegistration.findOne({
        $or: queryConditions,
      });

      if (concurrentReg) {
        if (concurrentReg.paymentStatus === "paid" || concurrentReg.registrationStatus === "confirmed") {
          return {
            alreadyRegistered: true,
            message: "You are already registered for this event.",
            registration: concurrentReg,
          };
        }

        concurrentReg.fullName = fullName;
        concurrentReg.email = rawEmail;
        concurrentReg.phoneNumber = normalizedPhone;
        concurrentReg.participantType = participantType;
        concurrentReg.selectedPass = selectedPassKey;
        concurrentReg.amount = payableAmount;
        concurrentReg.orderId = rzpOrder.id;
        concurrentReg.receipt = receipt;
        concurrentReg.paymentStatus = "pending";
        if (user && user._id) concurrentReg.userId = user._id;

        regDoc = await concurrentReg.save();
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }

  return {
    success: true,
    order: {
      id: rzpOrder.id,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency || "INR",
    },
    keyId: process.env.RAZORPAY_KEY_ID || "",
    registrationId: regDoc._id,
    reusedPendingOrder: false,
    event: {
      id: event._id,
      title: event.title,
      startDate: event.startDate,
      location: event.location,
    },
    summary: {
      eventTitle: event.title,
      fullName,
      email: rawEmail,
      phoneNumber: normalizedPhone,
      participantType,
      selectedPass: passInfo.title,
      amount: payableAmount,
    },
  };
};

/**
 * Securely verifies Razorpay payment signature & status, fulfills registration idempotently, updates event count & sends receipt email
 */
const verifyAndFulfillRegistration = async (payload = {}) => {
  // Normalize field names from request body
  const orderId =
    payload.razorpay_order_id || payload.razorpayOrderId || payload.orderId || payload.order_id;
  const paymentId =
    payload.razorpay_payment_id || payload.razorpayPaymentId || payload.paymentId || payload.payment_id;
  const signature =
    payload.razorpay_signature || payload.razorpaySignature || payload.signature;
  const registrationId =
    payload.registrationId || payload.registration_id || payload.id;

  if (!orderId || !paymentId || !signature) {
    throw new ApiError(400, "Missing required Razorpay payment verification parameters");
  }

  // Find registration by orderId or registrationId
  const queryConditions = [];
  if (registrationId && mongoose.Types.ObjectId.isValid(registrationId)) {
    queryConditions.push({ _id: registrationId });
  }
  if (orderId) {
    queryConditions.push({ orderId });
  }

  const registration = await EventRegistration.findOne({ $or: queryConditions });
  if (!registration) {
    throw new ApiError(404, "Event registration record not found for this payment");
  }

  const event = await Event.findById(registration.eventId);
  if (!event) {
    throw new ApiError(404, "Associated event not found");
  }

  const selectedPassKey = (registration.selectedPass || "").toLowerCase().trim();
  const passInfo = PASS_CONFIG[selectedPassKey];

  // EventRegistration.amount is stored in Rupees (INR)
  // expectedAmountPaise is calculated in Paise (subunits: rupees * 100)
  const expectedAmountPaise = passInfo
    ? passInfo.amountInSubunits
    : Math.round((registration.amount || 0) * 100);

  // Idempotency check: if registration is already paid & confirmed, return existing confirmation
  if (registration.paymentStatus === "paid" && registration.registrationStatus === "confirmed") {
    return {
      success: true,
      alreadyVerified: true,
      message: "Registration already confirmed",
      registration: {
        registrationId: registration._id,
        fullName: registration.fullName,
        email: registration.email,
        phoneNumber: registration.phoneNumber,
        participantType: registration.participantType,
        selectedPassKey: registration.selectedPass,
        selectedPassTitle: passInfo ? passInfo.title : registration.selectedPass,
        amount: registration.amount,
        paymentStatus: "paid",
        registrationStatus: "confirmed",
        receipt: registration.receipt,
        paymentId: registration.paymentId,
        registeredAt: registration.registeredAt,
        paidAt: registration.paidAt,
      },
      event: {
        id: event._id,
        title: event.title,
        startDate: event.startDate,
        endDate: event.endDate,
        location: event.location,
        meetingUrl: event.meetingUrl,
      },
    };
  }

  // 1. Verify HMAC Signature using stored order ID and returned payment ID
  const isSignatureValid = razorpayService.verifySignature(
    orderId,
    paymentId,
    signature
  );

  if (!isSignatureValid) {
    registration.paymentStatus = "failed";
    await registration.save();
    throw new ApiError(400, "Payment verification failed. Invalid Razorpay signature.");
  }

  // 2. Fetch Razorpay Order and Payment for strict amount verification if Razorpay API keys are configured
  if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
    try {
      const registrationAmountPaise = Math.round((registration.amount || 0) * 100);

      // Fetch Razorpay Order
      const rzpOrder = await razorpayService.fetchOrder(orderId);
      if (rzpOrder && rzpOrder.amount) {
        if (rzpOrder.amount !== expectedAmountPaise && rzpOrder.amount !== registrationAmountPaise) {
          console.error(
            `[Payment Verification Error] Razorpay order amount (${rzpOrder.amount} paise) !== expected amount (${expectedAmountPaise} paise) or registration amount (${registrationAmountPaise} paise)`
          );
          throw new ApiError(400, "Payment amount mismatch with Razorpay order record");
        }
      }

      // Fetch Razorpay Payment
      const rzpPayment = await razorpayService.fetchPayment(paymentId);
      if (!rzpPayment || (rzpPayment.status !== "captured" && rzpPayment.status !== "authorized")) {
        registration.paymentStatus = "failed";
        await registration.save();
        throw new ApiError(
          400,
          `Razorpay payment status is not successful. Status: ${rzpPayment?.status || "unknown"}`
        );
      }

      if (rzpPayment.amount && rzpPayment.amount !== expectedAmountPaise && rzpPayment.amount !== registrationAmountPaise) {
        console.error(
          `[Payment Verification Error] Razorpay payment amount (${rzpPayment.amount} paise) !== expected amount (${expectedAmountPaise} paise) or registration amount (${registrationAmountPaise} paise)`
        );
        throw new ApiError(400, "Payment amount mismatch with Razorpay payment record");
      }

      if (rzpPayment.order_id && rzpPayment.order_id !== orderId) {
        throw new ApiError(400, "Payment order ID mismatch with Razorpay record");
      }
    } catch (err) {
      if (err instanceof ApiError) throw err;
      console.warn("Razorpay API fetch warning during verification:", err.message);
    }
  }

  // Update registration record to paid & confirmed
  registration.paymentId = paymentId;
  registration.razorpaySignature = signature;
  registration.paymentStatus = "paid";
  registration.registrationStatus = "confirmed";
  registration.paidAt = new Date();
  await registration.save();

  // Update event registered count accurately
  const totalPaidCount = await EventRegistration.countDocuments({
    eventId: registration.eventId,
    paymentStatus: "paid",
  });
  event.registeredCount = totalPaidCount;
  await event.save();

  // Dispatch confirmation email
  try {
    const emailHtml = generateEventRegistrationEmailHtml({
      registrationId: registration._id.toString(),
      fullName: registration.fullName,
      email: registration.email,
      phoneNumber: registration.phoneNumber,
      participantType: registration.participantType,
      selectedPassTitle: passInfo ? passInfo.title : registration.selectedPass,
      amount: registration.amount,
      eventTitle: event.title,
      eventStartDate: event.startDate,
      eventLocation: event.location,
      meetingUrl: event.meetingUrl,
      receipt: registration.receipt,
    });

    sendEmail({
      to: registration.email,
      subject: `🎉 Registration Confirmed: ${event.title}`,
      html: emailHtml,
      text: `Your registration for ${event.title} is confirmed. Registration ID: ${registration._id}. Amount Paid: ₹${registration.amount}.`,
    }).catch((emailErr) => {
      console.error("⚠️ Failed to dispatch event confirmation email:", emailErr.message);
    });
  } catch (emailErr) {
    console.error("⚠️ Email generation error:", emailErr.message);
  }

  return {
    success: true,
    message: "Registration successful!",
    registration: {
      registrationId: registration._id,
      fullName: registration.fullName,
      email: registration.email,
      phoneNumber: registration.phoneNumber,
      participantType: registration.participantType,
      selectedPassKey: registration.selectedPass,
      selectedPassTitle: passInfo ? passInfo.title : registration.selectedPass,
      amount: registration.amount,
      paymentStatus: "paid",
      registrationStatus: "confirmed",
      receipt: registration.receipt,
      paymentId: registration.paymentId,
      registeredAt: registration.registeredAt,
      paidAt: registration.paidAt,
    },
    event: {
      id: event._id,
      title: event.title,
      startDate: event.startDate,
      endDate: event.endDate,
      location: event.location,
      meetingUrl: event.meetingUrl,
    },
  };
};

/**
 * Fetches confirmed registration details by registration ID
 */
const getRegistrationById = async (registrationId) => {
  if (!registrationId || !mongoose.Types.ObjectId.isValid(registrationId)) {
    throw new ApiError(400, "Invalid registration ID format");
  }

  const reg = await EventRegistration.findById(registrationId).lean();
  if (!reg) {
    throw new ApiError(404, "Registration record not found");
  }

  const event = await Event.findById(reg.eventId).lean();
  const passInfo = PASS_CONFIG[reg.selectedPass] || { title: reg.selectedPass };

  return {
    registration: {
      registrationId: reg._id,
      fullName: reg.fullName,
      email: reg.email,
      phoneNumber: reg.phoneNumber,
      participantType: reg.participantType,
      selectedPassKey: reg.selectedPass,
      selectedPassTitle: passInfo.title,
      amount: reg.amount,
      paymentStatus: reg.paymentStatus,
      registrationStatus: reg.registrationStatus,
      receipt: reg.receipt,
      paymentId: reg.paymentId,
      registeredAt: reg.registeredAt,
      paidAt: reg.paidAt,
    },
    event: event
      ? {
          id: event._id,
          title: event.title,
          startDate: event.startDate,
          endDate: event.endDate,
          location: event.location,
          meetingUrl: event.meetingUrl,
        }
      : null,
  };
};

// Existing Event Service functions preserved
const getUpcomingEvents = async (userId, { limit = 10 } = {}) => {
  limit = Math.min(Number(limit) || 10, 50);
  const cutoffDate = new Date();

  const events = await Event.find({
    status: "published",
    isDeleted: { $ne: true },
    startDate: { $gte: cutoffDate },
  })
    .sort({ startDate: 1 })
    .limit(limit)
    .lean();

  if (events.length === 0) {
    return { events: [], registeredEventIds: [] };
  }

  let registeredEventIds = [];
  if (userId) {
    const eventIds = events.map((e) => e._id);
    const regs = await EventRegistration.find({
      userId,
      eventId: { $in: eventIds },
      paymentStatus: "paid",
    }).select("eventId");
    registeredEventIds = regs.map((r) => r.eventId.toString());
  }

  const registeredSet = new Set(registeredEventIds);

  const formattedEvents = events.map((e) => ({
    ...e,
    isRegistered: registeredSet.has(e._id.toString()),
    isFull: e.capacity > 0 && e.registeredCount >= e.capacity,
  }));

  return {
    events: formattedEvents,
    registeredEventIds,
  };
};

const registerForEvent = async (eventId, user = null, bodyData = {}) => {
  if (!bodyData.selectedPass || !bodyData.participantType) {
    throw new ApiError(
      400,
      "Direct auto-registration is disabled. Please complete the registration form, select participant type and registration pass, and proceed through secure payment. Use POST /api/v1/event/:id/register-order."
    );
  }

  return createRegistrationOrder(eventId, bodyData, user);
};

const getEventById = async (eventId, userId) => {
  const event = await Event.findOne({ _id: eventId, isDeleted: { $ne: true } }).lean();
  if (!event) throw new ApiError(404, "Event not found");

  let isRegistered = false;
  if (userId) {
    const reg = await EventRegistration.findOne({
      eventId,
      userId,
      paymentStatus: "paid",
    });
    isRegistered = !!reg;
  }

  return {
    ...event,
    isRegistered,
    isFull: event.capacity > 0 && event.registeredCount >= event.capacity,
  };
};

const createEvent = async (adminId, data) => {
  if (!data.title || !data.startDate) {
    throw new ApiError(400, "Event title and start date are required");
  }

  const event = await Event.create({
    title: data.title.trim(),
    description: data.description || "",
    startDate: new Date(data.startDate),
    endDate: data.endDate ? new Date(data.endDate) : undefined,
    location: data.location || "Online",
    eventType: data.eventType || "offline",
    meetingUrl: data.meetingUrl || "",
    bannerUrl: data.bannerUrl || "",
    capacity: Number(data.capacity) || 0,
    status: data.status || "published",
    createdBy: adminId,
  });

  return event;
};

const updateEvent = async (eventId, data) => {
  const event = await Event.findOne({ _id: eventId, isDeleted: { $ne: true } });
  if (!event) throw new ApiError(404, "Event not found");

  if (data.title) event.title = data.title.trim();
  if (data.description !== undefined) event.description = data.description;
  if (data.startDate) event.startDate = new Date(data.startDate);
  if (data.endDate !== undefined) event.endDate = data.endDate ? new Date(data.endDate) : undefined;
  if (data.location !== undefined) event.location = data.location;
  if (data.eventType !== undefined) event.eventType = data.eventType;
  if (data.meetingUrl !== undefined) event.meetingUrl = data.meetingUrl;
  if (data.bannerUrl !== undefined) event.bannerUrl = data.bannerUrl;
  if (data.capacity !== undefined) event.capacity = Number(data.capacity) || 0;
  if (data.status) event.status = data.status;

  await event.save();
  return event;
};

const deleteEvent = async (eventId) => {
  const event = await Event.findByIdAndUpdate(
    eventId,
    { isDeleted: true, status: "cancelled" },
    { new: true },
  );
  if (!event) throw new ApiError(404, "Event not found");
  return event;
};

const getAdminEvents = async ({ limit = 20, page = 1, status } = {}) => {
  limit = Math.min(Number(limit) || 20, 100);
  page = Math.max(Number(page) || 1, 1);
  const skip = (page - 1) * limit;

  const q = { isDeleted: { $ne: true } };
  if (status) q.status = status;

  const [events, total] = await Promise.all([
    Event.find(q).sort({ startDate: -1 }).skip(skip).limit(limit).lean(),
    Event.countDocuments(q),
  ]);

  return {
    events,
    total,
    page,
    pages: Math.ceil(total / limit),
  };
};

const getEventRegistrations = async (eventId, { limit = 20, page = 1 } = {}) => {
  limit = Math.min(Number(limit) || 20, 100);
  page = Math.max(Number(page) || 1, 1);
  const skip = (page - 1) * limit;

  const event = await Event.findById(eventId).lean();
  if (!event) throw new ApiError(404, "Event not found");

  const filter = { eventId, paymentStatus: "paid" };

  const [registrations, total] = await Promise.all([
    EventRegistration.find(filter)
      .sort({ paidAt: -1, registeredAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate(
        "userId",
        "name avatar companyName role email investorType bio verificationLevel isVerified",
      )
      .lean(),
    EventRegistration.countDocuments(filter),
  ]);

  if (event.registeredCount !== total) {
    await Event.updateOne({ _id: eventId }, { registeredCount: total });
  }

  return {
    event: {
      _id: event._id,
      title: event.title,
      startDate: event.startDate,
      location: event.location,
      registeredCount: total,
    },
    registrations,
    total,
    page,
    pages: Math.ceil(total / limit),
  };
};

module.exports = {
  PASS_CONFIG,
  getPassConfig,
  createRegistrationOrder,
  verifyAndFulfillRegistration,
  getRegistrationById,
  getUpcomingEvents,
  registerForEvent,
  getEventById,
  createEvent,
  updateEvent,
  deleteEvent,
  getAdminEvents,
  getEventRegistrations,
};
