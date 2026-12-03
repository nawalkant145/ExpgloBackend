const axios = require("axios");
const crypto = require("crypto");
const ApiError = require("../../utils/ApiError");

const TERMINAL_ORDER_STATUSES = new Set(["EXPIRED", "TERMINATED", "CANCELLED", "FAILED"]);

/**
 * Resolves and validates Cashfree PG environment configuration.
 * Fails fast if production/sandbox credentials mismatch the active environment.
 */
const getCashfreeConfig = () => {
  const appId = (
    process.env.CASHFREE_APP_ID ||
    process.env.CASHFREE_CLIENT_ID ||
    process.env.CF_APP_ID ||
    ""
  ).trim();
  const secretKey = (
    process.env.CASHFREE_SECRET_KEY ||
    process.env.CASHFREE_CLIENT_SECRET ||
    process.env.CF_SECRET_KEY ||
    ""
  ).trim();
  const webhookSecret = (process.env.CASHFREE_WEBHOOK_SECRET || secretKey).trim();

  const inferredEnv = secretKey.includes("_prod_") ? "production" : "";
  const env = (
    process.env.CASHFREE_ENV ||
    inferredEnv ||
    process.env.NODE_ENV ||
    "sandbox"
  )
    .trim()
    .toLowerCase();

  const isProduction = env === "production" || env === "prod";
  const environment = isProduction ? "production" : "sandbox";
  const baseUrl = isProduction
    ? "https://api.cashfree.com/pg"
    : "https://sandbox.cashfree.com/pg";
  const apiVersion = (process.env.CASHFREE_API_VERSION || "2023-08-01").trim();

  if (isProduction) {
    if (!appId || !secretKey) {
      throw new ApiError(500, "Cashfree production credentials are not configured.");
    }
    if (secretKey.includes("_test_") || appId.toUpperCase().startsWith("TEST")) {
      throw new ApiError(
        500,
        "Sandbox Cashfree credentials cannot be used when CASHFREE_ENV=production."
      );
    }
  } else if (secretKey.includes("_prod_")) {
    throw new ApiError(
      500,
      "Production Cashfree credentials detected while CASHFREE_ENV is set to sandbox."
    );
  }

  return { appId, secretKey, webhookSecret, baseUrl, apiVersion, isProduction, environment };
};

const canUseDevMock = (config) =>
  !config.isProduction &&
  process.env.NODE_ENV !== "production" &&
  (!config.appId || !config.secretKey);

const getHeaders = (config = getCashfreeConfig()) => {
  if (!config.appId || !config.secretKey) {
    console.warn(
      "[Cashfree Warning] CASHFREE_APP_ID or CASHFREE_SECRET_KEY is not set in environment."
    );
  }
  return {
    "x-api-version": config.apiVersion,
    "x-client-id": config.appId,
    "x-client-secret": config.secretKey,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
};

const isValidHttpUrl = (value, requireHttps = false) => {
  if (!value || typeof value !== "string") return false;
  try {
    const parsed = new URL(value.trim());
    if (requireHttps) return parsed.protocol === "https:";
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};

const buildOrderMeta = (orderMeta = {}, isProduction = false) => {
  const meta = {};
  const returnUrl = orderMeta.returnUrl || process.env.CASHFREE_RETURN_URL || "";
  const notifyUrl = orderMeta.notifyUrl || process.env.CASHFREE_NOTIFY_URL || "";

  if (isValidHttpUrl(returnUrl, isProduction)) {
    meta.return_url = returnUrl.trim();
  }
  if (isValidHttpUrl(notifyUrl, isProduction)) {
    meta.notify_url = notifyUrl.trim();
  }
  return Object.keys(meta).length > 0 ? meta : undefined;
};

const sanitizeCustomerDetails = (customerDetails = {}) => {
  const rawPhone = String(
    customerDetails.customerPhone || customerDetails.phone || customerDetails.phoneNumber || ""
  ).replace(/\D/g, "");
  const formattedPhone = rawPhone.length >= 10 ? rawPhone.slice(-10) : "9999999999";

  const customerId =
    String(
      customerDetails.customerId ||
        customerDetails.userId ||
        customerDetails._id ||
        `cust_${Date.now()}`
    )
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 50) || `cust_${Date.now()}`;

  const customerName =
    String(
      customerDetails.customerName ||
        customerDetails.name ||
        customerDetails.fullName ||
        "Valued Customer"
    )
      .trim()
      .slice(0, 100) || "Valued Customer";

  const candidateEmail = String(
    customerDetails.customerEmail || customerDetails.email || ""
  ).trim();
  const customerEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidateEmail)
    ? candidateEmail.slice(0, 100)
    : "customer@expglo.com";

  return {
    customer_id: customerId,
    customer_name: customerName,
    customer_email: customerEmail,
    customer_phone: formattedPhone,
  };
};

const createOrder = async ({
  orderId,
  orderAmount,
  orderCurrency = "INR",
  customerDetails = {},
  orderMeta = {},
  orderNote = "",
}) => {
  const config = getCashfreeConfig();
  const { baseUrl, isProduction, environment } = config;

  const amount = Number(orderAmount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ApiError(400, "Invalid order amount for payment");
  }

  const cleanOrderId = String(orderId || `order_${Date.now()}`)
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 45);

  const payload = {
    order_id: cleanOrderId,
    order_amount: Math.round(amount * 100) / 100,
    order_currency: String(orderCurrency || "INR").toUpperCase(),
    customer_details: sanitizeCustomerDetails(customerDetails),
    order_note: String(orderNote || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200),
  };

  const resolvedMeta = buildOrderMeta(orderMeta, isProduction);
  if (resolvedMeta) {
    payload.order_meta = resolvedMeta;
  }

  if (canUseDevMock(config)) {
    console.warn(
      `[Cashfree Dev Mode] Keys missing. Generating local mock order for orderId: ${cleanOrderId}`
    );
    return {
      cf_order_id: `cf_mock_${Date.now()}`,
      order_id: cleanOrderId,
      order_amount: payload.order_amount,
      order_currency: payload.order_currency,
      payment_session_id: `session_mock_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      order_status: "ACTIVE",
      environment: "sandbox",
      isDevMock: true,
    };
  }

  try {
    const response = await axios.post(`${baseUrl}/orders`, payload, {
      headers: getHeaders(config),
      timeout: 15000,
    });

    const data = response.data;
    return {
      cf_order_id: data.cf_order_id,
      order_id: data.order_id,
      order_amount: data.order_amount,
      order_currency: data.order_currency,
      payment_session_id: data.payment_session_id,
      order_status: data.order_status,
      environment,
      raw: data,
    };
  } catch (err) {
    const errorData = err.response?.data;
    const errorMsg =
      errorData?.message ||
      errorData?.error ||
      err.message ||
      "Failed to create Cashfree order";
    console.error(
      `[Cashfree Order Error] Env: ${environment} | Status: ${err.response?.status} | Message: ${errorMsg}`,
      errorData
    );
    throw new ApiError(
      err.response?.status || 502,
      `Cashfree Gateway Error: ${errorMsg}`
    );
  }
};

const getOrder = async (orderId) => {
  const config = getCashfreeConfig();
  if (canUseDevMock(config)) {
    return { order_id: orderId, order_status: "PAID", isDevMock: true };
  }

  const cleanOrderId = String(orderId || "").trim();
  if (!cleanOrderId) {
    throw new ApiError(400, "Order ID is required");
  }

  try {
    const response = await axios.get(
      `${config.baseUrl}/orders/${encodeURIComponent(cleanOrderId)}`,
      {
        headers: getHeaders(config),
        timeout: 10000,
      }
    );
    return response.data;
  } catch (err) {
    const errorData = err.response?.data;
    const msg = errorData?.message || err.message || "Failed to fetch Cashfree order";
    console.error(`[Cashfree Fetch Order Error] Order: ${cleanOrderId} | ${msg}`);
    throw new ApiError(err.response?.status || 502, msg);
  }
};

const getOrderPayments = async (orderId) => {
  const config = getCashfreeConfig();
  if (canUseDevMock(config)) {
    return [
      {
        cf_payment_id: `cf_mock_pay_${Date.now()}`,
        payment_status: "SUCCESS",
        payment_amount: 0,
        payment_currency: "INR",
        isDevMock: true,
      },
    ];
  }

  const cleanOrderId = String(orderId || "").trim();
  if (!cleanOrderId) return [];

  try {
    const response = await axios.get(
      `${config.baseUrl}/orders/${encodeURIComponent(cleanOrderId)}/payments`,
      {
        headers: getHeaders(config),
        timeout: 10000,
      }
    );
    return Array.isArray(response.data) ? response.data : [];
  } catch (err) {
    const status = err.response?.status;
    const errorData = err.response?.data;
    const msg =
      errorData?.message || err.message || "Failed to fetch order payments from Cashfree";
    if (status === 401 || status === 403) {
      console.error(`[Cashfree Auth Error] Status: ${status} | ${msg}`);
      throw new ApiError(502, `Cashfree authentication failed: ${msg}`);
    }
    console.warn(`[Cashfree Payments Fetch Warning] Order: ${cleanOrderId} | ${msg}`);
    return [];
  }
};

const matchesExpectedAmountAndCurrency = (
  paidAmount,
  paidCurrency,
  expectedAmountRupees,
  expectedCurrency
) => {
  if (expectedAmountRupees !== null && expectedAmountRupees !== undefined) {
    const expected = Number(expectedAmountRupees);
    const actual = Number(paidAmount);
    if (Number.isFinite(expected) && expected > 0) {
      if (!Number.isFinite(actual) || actual + 0.01 < expected) {
        return {
          valid: false,
          reason: `Paid amount (${actual}) is less than expected order amount (${expected})`,
        };
      }
    }
  }

  if (expectedCurrency && paidCurrency) {
    if (String(paidCurrency).toUpperCase() !== String(expectedCurrency).toUpperCase()) {
      return {
        valid: false,
        reason: `Currency mismatch: expected ${expectedCurrency}, got ${paidCurrency}`,
      };
    }
  }

  return { valid: true };
};

const verifyPayment = async (
  orderId,
  expectedAmountRupees = null,
  expectedCurrency = "INR"
) => {
  const config = getCashfreeConfig();
  const cleanOrderId = String(orderId || "").trim();
  if (!cleanOrderId) {
    return {
      isSuccess: false,
      isPaid: false,
      isTerminalFailure: false,
      message: "Order ID is missing for Cashfree verification",
    };
  }

  if (canUseDevMock(config)) {
    const mockId = `cf_mock_pay_${Date.now()}`;
    return {
      isSuccess: true,
      isPaid: true,
      paymentId: mockId,
      cfPaymentId: mockId,
      orderStatus: "PAID",
      paymentAmount: expectedAmountRupees || 0,
      paymentMethod: "Cashfree Mock",
      isDevMock: true,
    };
  }

  const payments = await getOrderPayments(cleanOrderId);

  const successfulPayment = payments.find(
    (p) => String(p.payment_status).toUpperCase() === "SUCCESS"
  );

  if (successfulPayment) {
    const check = matchesExpectedAmountAndCurrency(
      successfulPayment.payment_amount,
      successfulPayment.payment_currency,
      expectedAmountRupees,
      expectedCurrency
    );
    if (!check.valid) {
      console.error("[Cashfree Amount/Currency Mismatch]", {
        orderId: cleanOrderId,
        reason: check.reason,
      });
      return {
        isSuccess: false,
        isPaid: false,
        isTerminalFailure: true,
        orderStatus: "AMOUNT_MISMATCH",
        message: check.reason,
      };
    }

    const paymentId = String(
      successfulPayment.cf_payment_id || successfulPayment.payment_id || `cf_pay_${Date.now()}`
    );
    return {
      isSuccess: true,
      isPaid: true,
      paymentId,
      cfPaymentId: paymentId,
      orderStatus: "PAID",
      paymentAmount: successfulPayment.payment_amount,
      paymentCurrency: successfulPayment.payment_currency || expectedCurrency,
      paymentMethod: successfulPayment.payment_group || "Cashfree PG",
      paymentTime: successfulPayment.payment_time,
      payment: successfulPayment,
    };
  }

  const order = await getOrder(cleanOrderId).catch((err) => {
    if (err.statusCode === 401 || err.statusCode === 403) {
      throw err;
    }
    return null;
  });
  const orderStatus = String(order?.order_status || "").toUpperCase();

  console.log("[Cashfree Order Verification Check]", {
    orderId: cleanOrderId,
    environment: config.environment,
    orderStatus,
    paymentsCount: payments?.length || 0,
    paymentStatuses: payments.map((p) => p.payment_status),
  });

  if (order && (orderStatus === "PAID" || orderStatus === "COMPLETED")) {
    const check = matchesExpectedAmountAndCurrency(
      order.order_amount,
      order.order_currency,
      expectedAmountRupees,
      expectedCurrency
    );
    if (!check.valid) {
      console.error("[Cashfree Order Amount/Currency Mismatch]", {
        orderId: cleanOrderId,
        reason: check.reason,
      });
      return {
        isSuccess: false,
        isPaid: false,
        isTerminalFailure: true,
        orderStatus: "AMOUNT_MISMATCH",
        message: check.reason,
      };
    }

    const paymentId = `cf_paid_${cleanOrderId}`;
    return {
      isSuccess: true,
      isPaid: true,
      paymentId,
      cfPaymentId: paymentId,
      orderStatus,
      paymentAmount: order.order_amount,
      paymentCurrency: order.order_currency || expectedCurrency,
      paymentMethod: "Cashfree PG",
      payment: order,
    };
  }

  const hasFailedAttempt = payments.some((p) =>
    ["FAILED", "CANCELLED", "VOID", "USER_DROPPED"].includes(
      String(p.payment_status).toUpperCase()
    )
  );
  const isTerminalFailure =
    TERMINAL_ORDER_STATUSES.has(orderStatus) ||
    (orderStatus !== "ACTIVE" && hasFailedAttempt);

  return {
    isSuccess: false,
    isPaid: false,
    isTerminalFailure,
    orderStatus: orderStatus || "PENDING",
    message: "No successful payment found on Cashfree for this order.",
    payments,
  };
};

const verifyWebhookSignature = (rawBody, signature, timestamp) => {
  let webhookSecret = "";
  try {
    webhookSecret = getCashfreeConfig().webhookSecret;
  } catch (err) {
    console.error("[Cashfree Webhook Config Error]:", err.message);
    return false;
  }

  if (!webhookSecret || !signature || !timestamp) return false;
  if (!Buffer.isBuffer(rawBody) && typeof rawBody !== "string") {
    return false;
  }

  try {
    const bodyString = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody;
    const payload = `${String(timestamp).trim()}${bodyString}`;
    const expected = crypto
      .createHmac("sha256", webhookSecret)
      .update(payload)
      .digest("base64");

    const expectedBuf = Buffer.from(expected, "utf8");
    const receivedBuf = Buffer.from(String(signature).trim(), "utf8");
    if (expectedBuf.length !== receivedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuf, receivedBuf);
  } catch (err) {
    console.error("[Cashfree Webhook Signature Error]:", err.message);
    return false;
  }
};

module.exports = {
  getCashfreeConfig,
  createOrder,
  getOrder,
  getOrderPayments,
  verifyPayment,
  verifyWebhookSignature,
};
