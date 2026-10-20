const mongoose = require("mongoose");
const Event = require("./event.model");
const EventRegistration = require("./eventRegistration.model");
const razorpayService = require("../payment/razorpay.service");
const { sendEmail } = require("../../utils/sendEmail");
const { generateEventRegistrationEmailHtml } = require("./eventEmail.template");
const { isValidEmail, isValidPhone, normalizePhone } = require("../auth/auth.validation");
const ApiError = require("../../utils/ApiError");

// Default Event Registration Passes (Used as fallback for legacy events)
const DEFAULT_PASSES = [
  {
    _id: "pitch_performer",
    name: "Pitch Performer",
    price: 999,
    description: "Pitch your startup live to verified investors.",
    badge: "🔥 MOST POPULAR",
    badgeType: "popular",
    recommended: false,
    features: [
      "Live 5-min pitch slot on stage / virtual room",
      "Featured pitch deck distribution to attending investors",
      "Direct 1-on-1 Q&A & instant feedback session",
    ],
    isActive: true,
    displayOrder: 1,
  },
  {
    _id: "attendee",
    name: "Attendee Pass",
    price: 499,
    description: "Attend & network with founders & investors.",
    badge: "Standard",
    badgeType: "standard",
    recommended: false,
    features: [
      "Access to attend all live sessions",
      "General event networking & chat room",
      "Access to event replays & deck archives",
    ],
    isActive: true,
    displayOrder: 2,
  },
  {
    _id: "investor",
    name: "Investor Pass",
    price: 1999,
    description: "VIP networking lounge & exclusive investor access.",
    badge: "👑 VIP ACCESS",
    badgeType: "vip",
    recommended: false,
    features: [
      "VIP investor networking lounge & direct founder intros",
      "Early access to pre-event deal book & pitch decks",
      "Direct 1-on-1 private meeting scheduling",
    ],
    isActive: true,
    displayOrder: 3,
  },
];

/**
 * Resolves event registration passes from DB or defaults, formatted with metadata
 */
const resolveEventPasses = (event, participantType = "") => {
  const normRole = (participantType || "").toLowerCase().trim();

  let rawPasses = [];
  if (event && Array.isArray(event.registrationPasses) && event.registrationPasses.length > 0) {
    rawPasses = event.registrationPasses.filter((p) => p.isActive !== false);
  }

  if (rawPasses.length === 0) {
    rawPasses = DEFAULT_PASSES;
  }

  const sorted = [...rawPasses].sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));

  return sorted.map((p) => {
    const id = p._id ? p._id.toString() : p.id || p.name.toLowerCase().replace(/\s+/g, "_");
    const name = p.name || p.title || "Pass";
    const price = typeof p.price === "number" ? Math.max(0, p.price) : 0;
    const features = Array.isArray(p.features) ? p.features : Array.isArray(p.benefits) ? p.benefits : [];

    let isRecommended = !!p.recommended;
    if (!isRecommended) {
      if (normRole === "founder" && (id === "pitch_performer" || name.toLowerCase().includes("pitch"))) {
        isRecommended = true;
      } else if (normRole === "investor" && (id === "investor" || name.toLowerCase().includes("investor"))) {
        isRecommended = true;
      }
    }

    return {
      _id: id,
      id,
      name,
      title: name,
      price,
      amountInSubunits: Math.round(price * 100),
      description: p.description || "",
      badge: p.badge || "",
      badgeType: p.badgeType || "standard",
      recommended: isRecommended,
      isRecommended,
      features,
      benefits: features,
      isActive: p.isActive !== false,
      displayOrder: p.displayOrder || 0,
    };
  });
};

/**
 * Finds matching pass for an event by pass ID or name
 */
const findMatchingPass = (event, selectedPassKey) => {
  if (!selectedPassKey) return null;
  const key = selectedPassKey.toString().trim();
  const keyLower = key.toLowerCase();

  const passes = resolveEventPasses(event);

  return (
    passes.find(
      (p) =>
        p.id === key ||
        p._id === key ||
        p.name.toLowerCase() === keyLower ||
        p.title.toLowerCase() === keyLower ||
        p.id.toLowerCase() === keyLower
    ) || null
  );
};

/**
 * Helper to sanitize registration passes array for event creation & update
 */
const sanitizePasses = (passes) => {
  if (!Array.isArray(passes)) return [];
  return passes
    .filter((p) => p && typeof p === "object" && (p.name || "").trim())
    .map((p, idx) => ({
      name: p.name.trim(),
      price: Math.max(0, Number(p.price) || 0),
      description: p.description ? p.description.trim() : "",
      badge: p.badge ? p.badge.trim() : "",
      badgeType: ["popular", "standard", "vip", "custom"].includes(p.badgeType)
        ? p.badgeType
        : "standard",
      recommended: !!p.recommended,
      features: Array.isArray(p.features)
        ? p.features.map((f) => f.toString().trim()).filter(Boolean)
        : [],
      isActive: p.isActive !== false,
      displayOrder: Number(p.displayOrder) || idx + 1,
    }));
};

/**
 * Returns available event registration passes (per event or global defaults)
 */
const getPassConfig = async (eventId = "", participantType = "") => {
  let event = null;
  if (eventId && mongoose.Types.ObjectId.isValid(eventId)) {
    event = await Event.findById(eventId).lean();
  }
  return resolveEventPasses(event, participantType);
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
  const selectedPassKey = (data.selectedPass || data.passId || "").toString().trim();
  const passInfo = findMatchingPass(event, selectedPassKey);
  if (!passInfo) {
    throw new ApiError(
      400,
      "Invalid or inactive registration pass selected for this event."
    );
  }

  // Validate and parse quantity (supports multiple tickets for the same event)
  const quantity = Math.max(1, Math.min(20, parseInt(data.quantity, 10) || 1));

  // Check event capacity against requested quantity
  if (event.capacity > 0 && (event.registeredCount + quantity) > event.capacity) {
    const remaining = Math.max(0, event.capacity - (event.registeredCount || 0));
    throw new ApiError(
      400,
      remaining > 0
        ? `Only ${remaining} spot(s) remaining for this event. Please select a lower ticket quantity.`
        : "Registration for this event is full"
    );
  }

  // Backend calculates total payable amount (unit price * quantity)
  const unitPrice = passInfo.price;
  const payableAmount = unitPrice * quantity;
  const amountInSubunits = passInfo.amountInSubunits * quantity;

  // Build query to check for uncompleted/pending registration to reuse
  const queryConditions = [];
  if (user && user._id) {
    queryConditions.push({ eventId, userId: user._id });
  }
  if (rawEmail) {
    queryConditions.push({ eventId, email: rawEmail });
  }

  // Look ONLY for pending registration to reuse; paid registrations are never blocked or overwritten
  let pendingReg = await EventRegistration.findOne({
    $or: queryConditions,
    paymentStatus: "pending",
  }).sort({ createdAt: -1 });

  // SCENARIO FREE PASS: payableAmount is 0 (Free Registration)
  if (payableAmount === 0) {
    const freeReceipt = `evt_free_${eventId.toString().slice(-6)}_${Date.now().toString(36)}`;
    const freeOrderId = `free_ord_${eventId.toString().slice(-6)}_${Date.now().toString(36)}`;

    let freeReg;
    if (pendingReg) {
      pendingReg.fullName = fullName;
      pendingReg.email = rawEmail;
      pendingReg.phoneNumber = normalizedPhone;
      pendingReg.participantType = participantType;
      pendingReg.selectedPass = selectedPassKey;
      pendingReg.quantity = quantity;
      pendingReg.amount = 0;
      pendingReg.orderId = freeOrderId;
      pendingReg.receipt = freeReceipt;
      pendingReg.paymentId = "free_pass";
      pendingReg.paymentStatus = "paid";
      pendingReg.registrationStatus = "confirmed";
      pendingReg.paidAt = new Date();
      if (user && user._id) pendingReg.userId = user._id;
      freeReg = await pendingReg.save();
    } else {
      freeReg = await EventRegistration.create({
        eventId,
        userId: user?._id || null,
        fullName,
        email: rawEmail,
        phoneNumber: normalizedPhone,
        participantType,
        selectedPass: selectedPassKey,
        quantity,
        amount: 0,
        currency: "INR",
        orderId: freeOrderId,
        receipt: freeReceipt,
        paymentId: "free_pass",
        paymentStatus: "paid",
        registrationStatus: "confirmed",
        registeredAt: new Date(),
        paidAt: new Date(),
      });
    }

    // Update event registered count taking quantities into account
    const paidRegs = await EventRegistration.find({
      eventId,
      paymentStatus: "paid",
    }).select("quantity");
    event.registeredCount = paidRegs.reduce((sum, r) => sum + (r.quantity || 1), 0);
    await event.save();

    // Dispatch confirmation email for free pass
    try {
      const emailHtml = generateEventRegistrationEmailHtml({
        registrationId: freeReg._id.toString(),
        fullName: freeReg.fullName,
        email: freeReg.email,
        phoneNumber: freeReg.phoneNumber,
        participantType: freeReg.participantType,
        selectedPassTitle: `${passInfo ? passInfo.title : freeReg.selectedPass} (${quantity} Ticket${quantity > 1 ? "s" : ""})`,
        amount: 0,
        eventTitle: event.title,
        eventStartDate: event.startDate,
        eventLocation: event.location,
        meetingUrl: event.meetingUrl,
        receipt: freeReg.receipt,
      });

      sendEmail({
        to: freeReg.email,
        subject: `🎉 Registration Confirmed: ${event.title}`,
        html: emailHtml,
        text: `Your registration for ${event.title} is confirmed (${quantity} ticket(s)). Registration ID: ${freeReg._id}.`,
      }).catch((emailErr) => {
        console.error("⚠️ Failed to dispatch free event confirmation email:", emailErr.message);
      });
    } catch (emailErr) {
      console.error("⚠️ Email generation error:", emailErr.message);
    }

    return {
      success: true,
      isFree: true,
      confirmed: true,
      message: "Registration successful!",
      registration: {
        registrationId: freeReg._id,
        fullName: freeReg.fullName,
        email: freeReg.email,
        phoneNumber: freeReg.phoneNumber,
        participantType: freeReg.participantType,
        selectedPassKey: freeReg.selectedPass,
        selectedPassTitle: passInfo ? passInfo.title : freeReg.selectedPass,
        quantity,
        amount: 0,
        paymentStatus: "paid",
        registrationStatus: "confirmed",
        receipt: freeReg.receipt,
        paymentId: freeReg.paymentId,
        registeredAt: freeReg.registeredAt,
        paidAt: freeReg.paidAt,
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

  const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000);

  // SCENARIO B: Re-use existing pending registration if recent and matching
  if (pendingReg) {
    const previousPassKey = (pendingReg.selectedPass || "").toLowerCase().trim();
    const previousAmount = pendingReg.amount;
    const previousQuantity = pendingReg.quantity || 1;

    const isOrderRecent = pendingReg.updatedAt && new Date(pendingReg.updatedAt) >= fifteenMinsAgo;
    const isSamePassAndAmount = previousPassKey === selectedPassKey && previousAmount === payableAmount && previousQuantity === quantity;

    pendingReg.fullName = fullName;
    pendingReg.email = rawEmail;
    pendingReg.phoneNumber = normalizedPhone;
    pendingReg.participantType = participantType;
    pendingReg.selectedPass = selectedPassKey;
    pendingReg.quantity = quantity;
    pendingReg.amount = payableAmount;
    if (user && user._id) pendingReg.userId = user._id;

    if (
      pendingReg.orderId &&
      pendingReg.paymentStatus === "pending" &&
      isSamePassAndAmount &&
      isOrderRecent
    ) {
      await pendingReg.save();
      return {
        success: true,
        order: {
          id: pendingReg.orderId,
          amount: amountInSubunits,
          currency: pendingReg.currency || "INR",
        },
        keyId: process.env.RAZORPAY_KEY_ID || "",
        registrationId: pendingReg._id,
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
          quantity,
          unitPrice,
          amount: payableAmount,
        },
      };
    }

    // Create fresh Razorpay order for updated pending registration
    const receipt = `evt_${eventId.toString().slice(-6)}_${Date.now().toString(36)}`;
    const rzpOrder = await razorpayService.createOrder(amountInSubunits, "INR", receipt, {
      eventId: eventId.toString(),
      email: rawEmail,
      selectedPass: selectedPassKey,
      participantType,
      quantity: quantity.toString(),
    });

    pendingReg.orderId = rzpOrder.id;
    pendingReg.receipt = receipt;
    pendingReg.paymentStatus = "pending";
    pendingReg.registrationStatus = "pending";
    pendingReg.currency = rzpOrder.currency || "INR";

    await pendingReg.save();

    return {
      success: true,
      order: {
        id: rzpOrder.id,
        amount: rzpOrder.amount,
        currency: rzpOrder.currency || "INR",
      },
      keyId: process.env.RAZORPAY_KEY_ID || "",
      registrationId: pendingReg._id,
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
        quantity,
        unitPrice,
        amount: payableAmount,
      },
    };
  }

  // SCENARIO C: New Registration record
  const receipt = `evt_${eventId.toString().slice(-6)}_${Date.now().toString(36)}`;
  const rzpOrder = await razorpayService.createOrder(amountInSubunits, "INR", receipt, {
    eventId: eventId.toString(),
    email: rawEmail,
    selectedPass: selectedPassKey,
    participantType,
    quantity: quantity.toString(),
  });

  const regDoc = await EventRegistration.create({
    eventId,
    userId: user?._id || null,
    fullName,
    email: rawEmail,
    phoneNumber: normalizedPhone,
    participantType,
    selectedPass: selectedPassKey,
    quantity,
    amount: payableAmount,
    currency: rzpOrder.currency || "INR",
    orderId: rzpOrder.id,
    receipt,
    paymentStatus: "pending",
    registrationStatus: "pending",
    registeredAt: new Date(),
  });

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
      quantity,
      unitPrice,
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

  const selectedPassKey = (registration.selectedPass || "").toString().trim();
  const passInfo = findMatchingPass(event, selectedPassKey);

  const qty = registration.quantity || 1;
  const expectedAmountPaise = passInfo
    ? passInfo.amountInSubunits * qty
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
        quantity: qty,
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

  // Update event registered count accurately by summing quantities
  const paidRegs = await EventRegistration.find({
    eventId: registration.eventId,
    paymentStatus: "paid",
  }).select("quantity");
  event.registeredCount = paidRegs.reduce((sum, r) => sum + (r.quantity || 1), 0);
  await event.save();

  // Dispatch confirmation email
  try {
    const emailHtml = generateEventRegistrationEmailHtml({
      registrationId: registration._id.toString(),
      fullName: registration.fullName,
      email: registration.email,
      phoneNumber: registration.phoneNumber,
      participantType: registration.participantType,
      selectedPassTitle: `${passInfo ? passInfo.title : registration.selectedPass} (${qty} Ticket${qty > 1 ? "s" : ""})`,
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
      text: `Your registration for ${event.title} is confirmed (${qty} ticket(s)). Registration ID: ${registration._id}. Amount Paid: ₹${registration.amount}.`,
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
      quantity: qty,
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

  const passInfo = findMatchingPass(event, reg.selectedPass) || { title: reg.selectedPass, name: reg.selectedPass };

  return {
    registration: {
      registrationId: reg._id,
      fullName: reg.fullName,
      email: reg.email,
      phoneNumber: reg.phoneNumber,
      participantType: reg.participantType,
      selectedPassKey: reg.selectedPass,
      selectedPassTitle: passInfo.title || passInfo.name || reg.selectedPass,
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
  let userBookingCounts = {};
  if (userId) {
    const eventIds = events.map((e) => e._id);
    const regs = await EventRegistration.find({
      userId,
      eventId: { $in: eventIds },
      paymentStatus: "paid",
    }).select("eventId quantity");
    regs.forEach((r) => {
      const eid = r.eventId.toString();
      registeredEventIds.push(eid);
      userBookingCounts[eid] = (userBookingCounts[eid] || 0) + (r.quantity || 1);
    });
  }

  const registeredSet = new Set(registeredEventIds);

  const formattedEvents = events.map((e) => ({
    ...e,
    isRegistered: registeredSet.has(e._id.toString()),
    userBookedCount: userBookingCounts[e._id.toString()] || 0,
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
  let userBookedCount = 0;
  if (userId) {
    const regs = await EventRegistration.find({
      eventId,
      userId,
      paymentStatus: "paid",
    }).select("quantity");
    if (regs.length > 0) {
      isRegistered = true;
      userBookedCount = regs.reduce((sum, r) => sum + (r.quantity || 1), 0);
    }
  }

  return {
    ...event,
    isRegistered,
    userBookedCount,
    isFull: event.capacity > 0 && event.registeredCount >= event.capacity,
  };
};

const createEvent = async (adminId, data) => {
  if (!data.title || !data.startDate) {
    throw new ApiError(400, "Event title and start date are required");
  }

  const passesToSave = Array.isArray(data.registrationPasses) && data.registrationPasses.length > 0
    ? sanitizePasses(data.registrationPasses)
    : sanitizePasses(DEFAULT_PASSES);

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
    registrationPasses: passesToSave,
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
  if (data.registrationPasses !== undefined) event.registrationPasses = sanitizePasses(data.registrationPasses);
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

const getUserBookedEvents = async (userId, userEmail, query = {}) => {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 50));
  const skip = (page - 1) * limit;

  const orConditions = [];
  if (userId) orConditions.push({ userId });
  if (userEmail) orConditions.push({ email: userEmail.toLowerCase().trim() });

  if (orConditions.length === 0) {
    return { bookings: [], total: 0, page: 1, pages: 0 };
  }

  const filter = {
    $or: orConditions,
    paymentStatus: "paid",
  };

  const [bookings, total] = await Promise.all([
    EventRegistration.find(filter)
      .sort({ paidAt: -1, registeredAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("eventId", "title description startDate endDate location eventType status bannerUrl")
      .lean(),
    EventRegistration.countDocuments(filter),
  ]);

  return {
    bookings: bookings.map((b) => ({
      _id: b._id,
      registrationId: b.receipt || b._id.toString(),
      eventId: b.eventId,
      event: b.eventId,
      fullName: b.fullName,
      email: b.email,
      phoneNumber: b.phoneNumber,
      participantType: b.participantType,
      selectedPass: b.selectedPass,
      quantity: b.quantity || 1,
      amount: b.amount,
      currency: b.currency || "INR",
      paymentStatus: b.paymentStatus,
      registrationStatus: b.registrationStatus,
      orderId: b.orderId,
      paymentId: b.paymentId,
      registeredAt: b.registeredAt || b.createdAt,
      paidAt: b.paidAt,
    })),
    total,
    page,
    pages: Math.ceil(total / limit),
  };
};

module.exports = {
  DEFAULT_PASSES,
  PASS_CONFIG: DEFAULT_PASSES,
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
  getUserBookedEvents,
};
