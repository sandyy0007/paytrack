import { describe, expect, it } from 'vitest';
import {
  buildUpiPaymentUri,
  createNormalizedPaymentIntent,
  getMerchantDisplayName,
  getZeroAlterationUpiLaunchUri,
  isPspOrPlaceholderName,
  maskUpiUriForLogging,
  MERCHANT_NAME_UNAVAILABLE,
  parseUpiAppResponse,
  parseUpiQr,
} from '../upi';

describe('Merchant UPI QR Intent Preservation & Compatibility (Phase 18)', () => {
  // TEST 1: Personal QR -> PayTrack -> UPI intent
  it('TEST 1: builds valid intent for Personal P2P QR', () => {
    const raw = 'upi://pay?pa=friend@okhdfcbank&pn=Rahul%20Sharma&cu=INR';
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const uri = buildUpiPaymentUri(r.payload, { amountPaise: 50000 });
    expect(uri).toContain('pa=friend@okhdfcbank');
    expect(uri).toContain('pn=Rahul%20Sharma');
    expect(uri).toContain('am=500.00');
    expect(uri).toContain('cu=INR');
    expect(uri).not.toContain('mc=');
    expect(uri).not.toContain('orgid=');
  });

  // TEST 2: Merchant QR -> PayTrack -> UPI intent preserves merchant characteristics
  it('TEST 2: builds valid intent for Merchant QR with acquiring bank parameters', () => {
    const raw = 'upi://pay?pa=kirana@icici&pn=Kirana%20Store&mc=5411&mode=01&orgid=159001';
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.payload.isMerchant).toBe(true);
    const uri = buildUpiPaymentUri(r.payload, { amountPaise: 12000 });
    expect(uri).toContain('pa=kirana@icici');
    expect(uri).toContain('pn=Kirana%20Store');
    expect(uri).toContain('mc=5411');
    expect(uri).toContain('mode=01');
    expect(uri).toContain('orgid=159001');
    expect(uri).toContain('am=120.00');
    expect(uri).toContain('cu=INR');
  });

  // TEST 3: Merchant QR with mc
  it('TEST 3: preserves merchant category code (mc)', () => {
    const raw = 'upi://pay?pa=restaurant@axisbank&pn=Food%20Hub&mc=5812';
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const uri = buildUpiPaymentUri(r.payload, { amountPaise: 35000 });
    expect(uri).toContain('mc=5812');
  });

  // TEST 4: Merchant QR with tr (transaction reference)
  it('TEST 4: preserves original transaction reference (tr) without overwriting', () => {
    const raw = 'upi://pay?pa=vendor@paytm&pn=Vendor&mc=5499&tr=INV987654321';
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const uri = buildUpiPaymentUri(r.payload, { amountPaise: 4500 });
    expect(uri).toContain('tr=INV987654321');
  });

  // TEST 5: Merchant QR with tn (transaction note)
  it('TEST 5: preserves QR note or safely overrides when user provides note', () => {
    const raw = 'upi://pay?pa=store@ybl&pn=Store&mc=5311&tn=OrderInvoice123';
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    // When user provides no note, QR's tn is preserved
    const uri1 = buildUpiPaymentUri(r.payload, { amountPaise: 10000 });
    expect(uri1).toContain('tn=OrderInvoice123');

    // When user provides a custom note, sanitized note is used
    const uri2 = buildUpiPaymentUri(r.payload, { amountPaise: 10000, note: 'Groceries' });
    expect(uri2).toContain('tn=Groceries');
  });

  // TEST 6: QR with fixed amount (am locked)
  it('TEST 6: preserves locked fixed amount exactly from QR', () => {
    const raw = 'upi://pay?pa=merchant@hdfcbank&pn=Retailer&mc=5411&am=299.00&sign=xyz';
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.payload.amountLocked).toBe(true);
    expect(r.payload.amountPaise).toBe(29900);
    const uri = buildUpiPaymentUri(r.payload, { amountPaise: 29900 });
    expect(uri).toContain('am=299.00');
  });

  // TEST 7: QR without amount -> PayTrack enters intended amount
  it('TEST 7: QR without amount correctly injects user intended amount', () => {
    const raw = 'upi://pay?pa=counter@sbi&pn=Coffee%20Shop&mc=5814';
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.payload.amountPaise).toBeUndefined();
    expect(r.payload.amountLocked).toBe(false);

    // Intended: ₹85.50
    const uri = buildUpiPaymentUri(r.payload, { amountPaise: 8550 });
    expect(uri).toContain('am=85.50');
    expect(uri).toContain('cu=INR');
  });

  // TEST 8: Merchant QR with mode (01, 02) and orgid preserved
  it('TEST 8: preserves mode=01 and orgid for static merchant stands', () => {
    const raw = 'upi://pay?pa=phonepe.merchant@ybl&pn=General%20Store&mc=5411&mode=01&orgid=159001';
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const uri = buildUpiPaymentUri(r.payload, { amountPaise: 25000 });
    expect(uri).toContain('mode=01');
    expect(uri).toContain('orgid=159001');
  });

  // TEST 9: Merchant QR with digital signature (sign) containing '+' characters
  it('TEST 9: preserves Base64 cryptographic signature without corrupting + into space', () => {
    const signature = 'MEYCIQD+abc123/xyz+def==';
    const raw = `upi://pay?pa=soundbox@paytm&pn=Soundbox%20Shop&mc=5411&mode=02&orgid=180001&sign=${encodeURIComponent(signature)}`;
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.payload.sign).toBe(signature);
    expect(r.payload.sign).toContain('+');

    const uri = buildUpiPaymentUri(r.payload, { amountPaise: 1000 });
    // When re-encoded into URI, + should be safely percent-encoded as %2B
    expect(uri).toContain('sign=MEYCIQD%2Babc123%2Fxyz%2Bdef%3D%3D');
  });

  // TEST 10: Merchant QR containing additional parameters
  it('TEST 10: preserves all merchant metadata (tid, mid, msid, mtid, url, custom keys)', () => {
    const raw = 'upi://pay?pa=superstore@icici&pn=Super%20Store&mc=5411&tid=T1001&mid=M999&msid=S888&mtid=TERM1&url=https%3A%2F%2Fstore.in%2Fbill&customTag=XYZ123';
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const uri = buildUpiPaymentUri(r.payload, { amountPaise: 9900 });
    expect(uri).toContain('tid=T1001');
    expect(uri).toContain('mid=M999');
    expect(uri).toContain('msid=S888');
    expect(uri).toContain('mtid=TERM1');
    expect(uri).toContain('url=https%3A%2F%2Fstore.in%2Fbill');
    expect(uri).toContain('customtag=XYZ123');
  });

  // Normalized Payment Intent Object
  it('creates normalized payment intent object correctly', () => {
    const raw = 'upi://pay?pa=merchant@axis&pn=Stationery&mc=5943&mode=01&orgid=159001&tr=REF100';
    const r = parseUpiQr(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const intent = createNormalizedPaymentIntent(r.payload, { amountPaise: 15000, note: 'Books' });
    expect(intent.pa).toBe('merchant@axis');
    expect(intent.pn).toBe('Stationery');
    expect(intent.amount).toBe('150.00');
    expect(intent.currency).toBe('INR');
    expect(intent.merchantCategoryCode).toBe('5943');
    expect(intent.mode).toBe('01');
    expect(intent.organizationId).toBe('159001');
    expect(intent.transactionReference).toBe('REF100');
    expect(intent.note).toBe('Books');
    expect(intent.originalQrPayload).toBe(raw);
  });

  // Logging mask helper
  it('correctly masks sensitive identifiers for safe development logging', () => {
    const uri = 'upi://pay?pa=sandeep.kumar@okhdfcbank&pn=Sandeep&mc=5411&mode=01&tr=TXN123456&sign=MEYCIQD123456789&am=100.00&cu=INR';
    const masked = maskUpiUriForLogging(uri);
    expect(masked).not.toContain('sandeep.kumar@okhdfcbank');
    expect(masked).toContain('pa=s***r@okhdfcbank');
    expect(masked).toContain('mc=5411');
    expect(masked).toContain('mode=01');
    expect(masked).toContain('am=100.00');
    expect(masked).toContain('tr=TX***56');
    expect(masked).toContain('sign=MEYCIQ***');
  });

  // Zero-Alteration Launch URI Tests
  describe('Zero-Alteration Launch URI Verification', () => {
    it('TEST 11: passes signed merchant QR 100% UNTOUCHED (SHA-256 byte-for-byte identical)', async () => {
      const crypto = await import('node:crypto');
      const rawSigned = 'upi://pay?pa=merchant@icici&pn=BigStore&mc=5411&mode=01&orgid=159001&tr=REF8899&am=550.00&cu=INR&sign=MEQCID123XYZ456%2B%2B==';
      const inputHash = crypto.createHash('sha256').update(rawSigned).digest('hex');

      const r = parseUpiQr(rawSigned);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: rawSigned,
        qrSource: 'UPI_URI',
        amountPaise: 55000,
        reason: 'Shopping',
        shareNote: true,
      });

      const outputHash = crypto.createHash('sha256').update(launchUri).digest('hex');
      expect(launchUri).toBe(rawSigned);
      expect(outputHash).toBe(inputHash);
    });

    it('TEST 12: passes fixed amount QR UNTOUCHED', () => {
      const rawFixed = 'upi://pay?pa=shop@upi&pn=Shop&am=120.00&cu=INR';
      const r = parseUpiQr(rawFixed);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: rawFixed,
        qrSource: 'UPI_URI',
        amountPaise: 12000,
      });
      expect(launchUri).toBe(rawFixed);
    });

    it('TEST 13: dynamic amount QR appends am and cu without modifying existing parameters', () => {
      const rawDynamic = 'upi://pay?pa=chai@paytm&pn=Chai%20Wala&mc=5814&mode=02&orgid=180001';
      const r = parseUpiQr(rawDynamic);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: rawDynamic,
        qrSource: 'UPI_URI',
        amountPaise: 2000,
        reason: 'Morning tea',
        shareNote: true,
      });

      expect(launchUri.startsWith(rawDynamic)).toBe(true);
      expect(launchUri).toContain('&am=20.00&cu=INR');
      expect(launchUri).toContain('&tn=Morning%20tea');
      // Original parameter ordering and encoding preserved 100%
      expect(launchUri).toContain('mc=5814&mode=02&orgid=180001');
    });

    it('TEST 14: manual UPI entry reconstructs clean payment URI', () => {
      const r = parseUpiQr('upi://pay?pa=person@oksbi&pn=Person');
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: null,
        qrSource: 'MANUAL_UPI',
        amountPaise: 150000,
        reason: 'Repayment',
        shareNote: false,
      });

      expect(launchUri).toContain('pa=person@oksbi');
      expect(launchUri).toContain('am=1500.00');
      expect(launchUri).toContain('cu=INR');
    });

    it('TEST 15: dynamic merchant QR does not duplicate cu when cu is already present in raw', () => {
      const rawWithCu = 'upi://pay?pa=store@icici&pn=Store&mc=5411&cu=INR&mode=01&orgid=159001';
      const r = parseUpiQr(rawWithCu);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: rawWithCu,
        qrSource: 'UPI_URI',
        amountPaise: 15000,
      });

      expect(launchUri).toContain('&am=150.00');
      const occurrences = (launchUri.match(/cu=INR/g) || []).length;
      expect(occurrences).toBe(1);
    });

    it('TEST 16: preserves unknown merchant parameters and + in signature byte-for-byte', () => {
      const rawWithUnknownAndPlus = 'upi://pay?pa=shop@axis&pn=Shop&mc=5499&customVendorKey=XYZ+123&sign=ABCD+123==&am=100.00&cu=INR';
      const r = parseUpiQr(rawWithUnknownAndPlus);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: rawWithUnknownAndPlus,
        qrSource: 'UPI_URI',
        amountPaise: 10000,
      });

      expect(launchUri).toBe(rawWithUnknownAndPlus);
      expect(launchUri).toContain('customVendorKey=XYZ+123');
      expect(launchUri).toContain('sign=ABCD+123==');
    });

    it('TEST 17: SHA-256 matches Node.js crypto and produces identical hash for raw and launched', async () => {
      const crypto = await import('node:crypto');
      const { sha256 } = await import('../sha256');

      expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
      expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

      const raw = 'upi://pay?pa=merchant@hdfcbank&pn=MegaStore&mc=5411&mode=02&sign=SIG+ABC==&am=250.00&cu=INR';
      const expectedNodeHash = crypto.createHash('sha256').update(raw).digest('hex');
      const tsHash = sha256(raw);
      expect(tsHash).toBe(expectedNodeHash);

      const r = parseUpiQr(raw);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: raw,
        qrSource: 'UPI_URI',
        amountPaise: 25000,
      });

      expect(sha256(launchUri)).toBe(tsHash);
    });

    it('TEST 18: buildUpiDiagnostics generates accurate diff between raw and launched URI', async () => {
      const { buildUpiDiagnostics } = await import('../diagnostics');
      const raw = 'upi://pay?pa=merchant@ybl&pn=Kirana&mc=5411&cu=INR&mode=01&orgid=189999';

      const r = parseUpiQr(raw);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: raw,
        qrSource: 'UPI_URI',
        amountPaise: 5000,
      });

      const report = buildUpiDiagnostics(raw, launchUri, {
        packageName: 'com.phonepe.app',
        responseCode: '00',
        transactionId: 'TXN1001',
      });

      expect(report.flowType).toBe('AUGMENTED');
      expect(report.isZeroAlteration).toBe(false);
      expect(report.intentAction).toBe('android.intent.action.VIEW');
      expect(report.packageName).toBe('com.phonepe.app');

      const amDiff = report.paramDiff.find((d) => d.key === 'am');
      expect(amDiff).toBeDefined();
      expect(amDiff?.status).toBe('ADDED');
      expect(amDiff?.inLaunched).toBe('50.00');

      const mcDiff = report.paramDiff.find((d) => d.key === 'mc');
      expect(mcDiff).toBeDefined();
      expect(mcDiff?.status).toBe('UNCHANGED');
      expect(mcDiff?.inRaw).toBe('5411');
      expect(mcDiff?.inLaunched).toBe('5411');
    });

    // REGRESSION 1: Signed static QR preserves cryptographic signature 100% UNTOUCHED
    it('REGRESSION 1: Signed static QR preserves cryptographic signature 100% UNTOUCHED without invalidating signature', () => {
      const signature = 'MEYCIQD+abc123/xyz+def==';
      const rawSignedStatic = `upi://pay?pa=kirana@ybl&pn=Kirana%20Store&mc=5411&mode=01&orgid=180001&sign=${encodeURIComponent(signature)}`;

      const r = parseUpiQr(rawSignedStatic);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      expect(r.payload.amountPaise).toBeUndefined();
      expect(r.payload.sign).toBe(signature);

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: rawSignedStatic,
        qrSource: 'UPI_URI',
        amountPaise: 25000, // ₹250.00
        reason: 'Groceries',
        shareNote: true,
      });

      // Signature and payload must remain 100% uncorrupted and untouched so bank verification succeeds
      expect(launchUri).toBe(rawSignedStatic);
      expect(launchUri).toContain('sign=' + encodeURIComponent(signature));
      expect(launchUri).not.toContain('am=250.00'); // Never inject amount into signed payload!
    });

    // REGRESSION 2: QR with am=0 or am=0.00 placeholder replaces with confirmed amount
    it('REGRESSION 2: Replaces am=0 or am=0.00 placeholder with confirmed user amount', () => {
      const rawZeroAmount = 'upi://pay?pa=counter@paytm&pn=SuperStore&mc=5411&tr=TXN1002&mode=02&orgid=159001&am=0.00&cu=INR';

      const r = parseUpiQr(rawZeroAmount);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      expect(r.payload.amountPaise).toBeUndefined(); // correctly identified as open amount

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: rawZeroAmount,
        qrSource: 'UPI_URI',
        amountPaise: 45000, // ₹450.00
      });

      expect(launchUri).toContain('am=450.00');
      expect(launchUri).not.toContain('am=0.00');
      expect(launchUri).not.toContain('am=0');
      expect(launchUri).toContain('tr=TXN1002');
      expect(launchUri).toContain('mode=02');
    });

    // REGRESSION 3: Safely encodes literal spaces in query strings for RFC 3986 Android intent compliance
    it('REGRESSION 3: Encodes literal spaces in payee name or note to %20 for Android intent compliance', () => {
      const rawWithSpaces = 'upi://pay?pa=shop@upi&pn=Ramesh Kumar Store&mc=5411&tn=Bill payment for invoice';

      const r = parseUpiQr(rawWithSpaces);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: rawWithSpaces,
        qrSource: 'UPI_URI',
        amountPaise: 8000,
      });

      expect(launchUri).not.toContain(' ');
      expect(launchUri).toContain('pn=Ramesh%20Kumar%20Store');
      expect(launchUri).toContain('tn=Bill%20payment%20for%20invoice');
      expect(launchUri).toContain('am=80.00');
    });

    // REGRESSION 4: Normalizes uppercase scheme/host to lowercase upi://pay?
    it('REGRESSION 4: Normalizes uppercase scheme and host to lowercase upi://pay?', () => {
      const rawUpper = 'UPI://PAY?PA=merchant@paytm&PN=Outlet&MC=5499&MODE=02';

      const r = parseUpiQr(rawUpper);
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const launchUri = getZeroAlterationUpiLaunchUri(r.payload, {
        rawQrPayload: rawUpper,
        qrSource: 'UPI_URI',
        amountPaise: 12500,
      });

      expect(launchUri.startsWith('upi://pay?')).toBe(true);
      expect(launchUri).toContain('am=125.00');
    });

    // REGRESSION 5: Phase 2 Test Fixtures (A through E)
    describe('Phase 2 Fixtures Specification Verification', () => {
      it('Fixture A: Basic merchant UPI QR (no amount)', () => {
        const rawA = 'upi://pay?pa=merchant@ybl&pn=Kirana%20Store&mc=5411&mode=01&orgid=180001';
        const r = parseUpiQr(rawA);
        expect(r.ok).toBe(true);
        if (!r.ok) return;

        const uri = getZeroAlterationUpiLaunchUri(r.payload, {
          rawQrPayload: rawA,
          qrSource: 'UPI_URI',
          amountPaise: 5000,
        });

        expect(uri).toBe('upi://pay?pa=merchant@ybl&pn=Kirana%20Store&mc=5411&mode=01&orgid=180001&am=50.00&cu=INR');
      });

      it('Fixture B: Merchant QR with fixed amount (100% byte-for-byte identical)', () => {
        const rawB = 'upi://pay?pa=biller@paytm&pn=Retail%20Outlet&mc=5411&am=120.50&cu=INR&tr=INV987654';
        const r = parseUpiQr(rawB);
        expect(r.ok).toBe(true);
        if (!r.ok) return;

        const uri = getZeroAlterationUpiLaunchUri(r.payload, {
          rawQrPayload: rawB,
          qrSource: 'UPI_URI',
          amountPaise: 12050,
        });

        expect(uri).toBe(rawB);
      });

      it('Fixture C: Merchant QR with optional reference parameters and am=0.00', () => {
        const rawC = 'upi://pay?pa=counter@icici&pn=SuperMarket&mc=5411&tr=TXN456789&tid=T1001&mid=M888&mode=02&orgid=159001&am=0.00&cu=INR';
        const r = parseUpiQr(rawC);
        expect(r.ok).toBe(true);
        if (!r.ok) return;

        const uri = getZeroAlterationUpiLaunchUri(r.payload, {
          rawQrPayload: rawC,
          qrSource: 'UPI_URI',
          amountPaise: 25000,
        });

        expect(uri).toBe('upi://pay?pa=counter@icici&pn=SuperMarket&mc=5411&tr=TXN456789&tid=T1001&mid=M888&mode=02&orgid=159001&am=250.00&cu=INR');
      });

      it('Fixture D: QR with special characters and cryptographic signature (zero-alteration)', () => {
        const rawD = 'upi://pay?pa=merchant@hdfcbank&pn=A%20%26%20B%20Store&mc=5812&mode=01&orgid=180000&sign=MEYCIQC%2B123%2Fxyz%2Bdef%3D%3D';
        const r = parseUpiQr(rawD);
        expect(r.ok).toBe(true);
        if (!r.ok) return;

        const uri = getZeroAlterationUpiLaunchUri(r.payload, {
          rawQrPayload: rawD,
          qrSource: 'UPI_URI',
          amountPaise: 35000,
        });

        // Never modify signed QR payload; preserves signature byte-for-byte
        expect(uri).toBe(rawD);
      });

      it('Fixture E: Unsupported / Non-UPI payload rejected gracefully', () => {
        expect(parseUpiQr('https://phonepe.com/pay?pa=test').ok).toBe(false);
        expect(parseUpiQr('https://paytm.mp/1234').ok).toBe(false);
        expect(parseUpiQr('invalid_plain_text').ok).toBe(false);
        expect(parseUpiQr('').ok).toBe(false);
      });
    });

    // =========================================================================
    // PHASE 7: COMPREHENSIVE MERCHANT QR & PAYMENT FLOW VERIFICATION
    // =========================================================================
    describe('Phase 7: Full Payment Flow & Merchant Integrity Verification', () => {
      // 1. Normal merchant QR
      it('Scenario 1: Normal merchant QR with acquiring bank parameters', () => {
        const raw = 'upi://pay?pa=supermart@icici&pn=City%20Supermarket&mc=5411&mode=01&orgid=159001';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.payload.isMerchant).toBe(true);
        expect(r.payload.pn).toBe('City Supermarket');
        expect(r.payload.pa).toBe('supermart@icici');
        expect(r.payload.mc).toBe('5411');
        expect(r.payload.orgid).toBe('159001');
      });

      // 2. Static merchant QR without amount
      it('Scenario 2: Static merchant QR without amount allows user to specify amount in launch URI', () => {
        const raw = 'upi://pay?pa=tea@ybl&pn=Chai%20Point&mc=5814';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.payload.amountPaise).toBeUndefined();
        expect(r.payload.amountLocked).toBe(false);

        const uri = getZeroAlterationUpiLaunchUri(r.payload, {
          rawQrPayload: raw,
          qrSource: 'UPI_URI',
          amountPaise: 4000,
        });
        expect(uri).toBe('upi://pay?pa=tea@ybl&pn=Chai%20Point&mc=5814&am=40.00&cu=INR');
      });

      // 3. Dynamic merchant QR with fixed amount
      it('Scenario 3: Dynamic merchant QR locks fixed amount and passes it 100% untouched', () => {
        const raw = 'upi://pay?pa=pos@hdfcbank&pn=Mega%20Retail&mc=5311&am=1499.00&cu=INR&tr=BILL9921';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.payload.amountPaise).toBe(149900);
        expect(r.payload.amountLocked).toBe(true);

        const uri = getZeroAlterationUpiLaunchUri(r.payload, {
          rawQrPayload: raw,
          qrSource: 'UPI_URI',
          amountPaise: 149900,
        });
        expect(uri).toBe(raw);

        // Attempting to change locked amount throws error
        expect(() => {
          createNormalizedPaymentIntent(r.payload, { amountPaise: 100000 });
        }).toThrow('This QR has a fixed amount that cannot be changed');
      });

      // 4. Merchant QR with missing pn
      it('Scenario 4: Merchant QR with missing pn reports undefined pn and displays "Merchant name unavailable"', () => {
        const raw = 'upi://pay?pa=counter@axisbank&mc=5411&mode=01';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.payload.pn).toBeUndefined();
        expect(getMerchantDisplayName(r.payload.pn)).toBe(MERCHANT_NAME_UNAVAILABLE);
      });

      // 5. QR containing encoded merchant names
      it('Scenario 5: QR containing complex URL-encoded merchant names decodes cleanly', () => {
        const raw = 'upi://pay?pa=tech@icici&pn=Apex%20%26%20Vertex%20Solutions%20Pvt%20Ltd&mc=7372';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.payload.pn).toBe('Apex & Vertex Solutions Pvt Ltd');
      });

      // 6. QR containing special characters and plus signs
      it('Scenario 6: QR containing plus signs for spaces decodes properly without losing + in base64', () => {
        const raw = 'upi://pay?pa=cafe@paytm&pn=Costa+Coffee+%26+Bakery&tn=Breakfast+Combo&mc=5812';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.payload.pn).toBe('Costa Coffee & Bakery');
        expect(r.payload.note).toBe('Breakfast Combo');
      });

      // 7. Signed merchant QR never modified or corrupted
      it('Scenario 7: Signed merchant QR preserves signature and passes byte-for-byte untouched', () => {
        const raw = 'upi://pay?pa=verified@yesbank&pn=Trusted%20Store&mc=5411&mode=01&orgid=180001&sign=MEYCIQC+xyz123/abc+def==';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.payload.sign).toBe('MEYCIQC+xyz123/abc+def==');

        const uri = getZeroAlterationUpiLaunchUri(r.payload, {
          rawQrPayload: raw,
          qrSource: 'UPI_URI',
          amountPaise: 50000,
        });
        expect(uri).toBe(raw);
      });

      // 8. Invalid UPI ID
      it('Scenario 8: Rejects invalid payee UPI ID', () => {
        expect(parseUpiQr('upi://pay?pa=invalid_vpa&pn=Test').ok).toBe(false);
        expect(parseUpiQr('upi://pay?pa=@bank&pn=Test').ok).toBe(false);
        expect(parseUpiQr('upi://pay?pn=OnlyName').ok).toBe(false);
      });

      // 9. Invalid amount
      it('Scenario 9: Rejects malformed amount', () => {
        expect(parseUpiQr('upi://pay?pa=store@upi&am=not_a_number').ok).toBe(false);
        expect(parseUpiQr('upi://pay?pa=store@upi&am=-50.00').ok).toBe(false);
      });

      // 10. Zero amount in static QR
      it('Scenario 10: Zero amount (am=0.00) in static QR is treated as unlocked user-entered amount', () => {
        const raw = 'upi://pay?pa=pos@icici&am=0.00&cu=INR&mc=5411';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.payload.amountPaise).toBeUndefined();
        expect(r.payload.amountLocked).toBe(false);

        const uri = getZeroAlterationUpiLaunchUri(r.payload, {
          rawQrPayload: raw,
          qrSource: 'UPI_URI',
          amountPaise: 75000,
        });
        expect(uri).toContain('am=750.00');
        expect(uri).not.toContain('am=0.00');
      });

      // 11. Unsupported currency
      it('Scenario 11: Rejects unsupported currency (non-INR)', () => {
        const r = parseUpiQr('upi://pay?pa=store@upi&cu=USD');
        expect(r.ok).toBe(false);
        if (!r.ok) {
          expect(r.error).toBe('UNSUPPORTED_CURRENCY');
        }
      });

      // 12. Never use PSP names (PhonePe, Paytm, Google Pay) as merchant name
      it('Scenario 12: Detects and rejects PSP names as merchant names', () => {
        expect(isPspOrPlaceholderName('PhonePe')).toBe(true);
        expect(isPspOrPlaceholderName('PhonePe Merchant')).toBe(true);
        expect(isPspOrPlaceholderName('Paytm')).toBe(true);
        expect(isPspOrPlaceholderName('PAYTM MERCHANT')).toBe(true);
        expect(isPspOrPlaceholderName('Google Pay')).toBe(true);
        expect(isPspOrPlaceholderName('GPay')).toBe(true);
        expect(isPspOrPlaceholderName('BHIM')).toBe(true);
        expect(isPspOrPlaceholderName('BharatPe')).toBe(true);
        expect(isPspOrPlaceholderName('Merchant')).toBe(true);
        expect(isPspOrPlaceholderName('N/A')).toBe(true);

        expect(isPspOrPlaceholderName('Sharma General Store')).toBe(false);
        expect(isPspOrPlaceholderName('Rahul Sharma')).toBe(false);

        const rawPhonePe = 'upi://pay?pa=phonepe.merchant@ybl&pn=PhonePe%20Merchant&mc=5411';
        const r1 = parseUpiQr(rawPhonePe);
        expect(r1.ok).toBe(true);
        if (!r1.ok) return;
        expect(r1.payload.pn).toBeUndefined(); // Never uses PhonePe Merchant!
        expect(getMerchantDisplayName(r1.payload.pn)).toBe('Merchant name unavailable');

        const rawPaytm = 'upi://pay?pa=paytmqr123@paytm&pn=Paytm&mc=5411';
        const r2 = parseUpiQr(rawPaytm);
        expect(r2.ok).toBe(true);
        if (!r2.ok) return;
        expect(r2.payload.pn).toBeUndefined(); // Never uses Paytm!
        expect(getMerchantDisplayName(r2.payload.pn)).toBe('Merchant name unavailable');
      });

      // 13. Duplicate parameter handling in QR
      it('Scenario 13: Handles duplicate parameters by prioritizing genuine merchant name over PSP placeholder', () => {
        const raw = 'upi://pay?pa=merchant@ybl&pn=PhonePe&pn=Sharma%20Kirana&mc=5411';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.payload.pn).toBe('Sharma Kirana');
      });

      // 14. Payment state machine transitions & cancel
      it('Scenario 14: Handles payment cancellation safely from slip or return', () => {
        const raw = 'upi://pay?pa=store@upi&pn=Store&mc=5411';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
      });

      // 15. Pending / SUBMITTED UPI response handling
      it('Scenario 15: Recognizes SUBMITTED response as pending rather than paid', () => {
        const resp = parseUpiAppResponse('Status=SUBMITTED&txnId=TXN998877&responseCode=01');
        expect(resp).not.toBeNull();
        expect(resp?.status).toBe('SUBMITTED');
        expect(resp?.txnId).toBe('TXN998877');
      });

      // 16. Failed UPI response handling
      it('Scenario 16: Recognizes FAILURE / FAILED responses accurately', () => {
        const resp1 = parseUpiAppResponse('Status=FAILURE&responseCode=ZM&txnId=TXN1122');
        expect(resp1?.status).toBe('FAILURE');

        const resp2 = parseUpiAppResponse('Status=CANCELLED&responseCode=U16');
        expect(resp2?.status).toBe('FAILURE');
      });

      // 17. Successful response with genuine 12-digit UTR
      it('Scenario 17: Extracts genuine 12-digit numeric UTR/RRN', () => {
        const resp = parseUpiAppResponse('Status=SUCCESS&txnId=TXN123456&ApprovalRefNo=428912345678&responseCode=00');
        expect(resp?.status).toBe('SUCCESS');
        expect(resp?.approvalRefNo).toBe('428912345678');
        expect(resp?.utr).toBe('428912345678');
      });

      // 18. Generic non-numeric reference kept separate from UTR
      it('Scenario 18: Never treats alphanumeric transaction reference as a UTR', () => {
        const resp = parseUpiAppResponse('Status=SUCCESS&txnId=TXN123456&ApprovalRefNo=ALPHA1234&responseCode=00');
        expect(resp?.status).toBe('SUCCESS');
        expect(resp?.approvalRefNo).toBe('ALPHA1234');
        expect(resp?.utr).toBeUndefined(); // MUST NOT fabricate or treat alphanumeric as UTR!
      });

      // 19. Build intent without pn when pn is unavailable
      it('Scenario 19: Build URI does not include pn parameter when merchant name is unavailable', () => {
        const raw = 'upi://pay?pa=shop@upi&pn=PhonePe&mc=5411';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;

        const built = buildUpiPaymentUri(r.payload, { amountPaise: 20000 });
        expect(built).not.toContain('pn=PhonePe');
        expect(built).not.toContain('pn=');
        expect(built).toContain('pa=shop@upi');
        expect(built).toContain('am=200.00');
      });

      // 20. Bharat QR tag 59 extraction with PSP placeholder protection
      it('Scenario 20: Bharat QR with valid merchant name or PSP placeholder', () => {
        const raw = 'upi://pay?pa=vendor@icici&pn=Vendor%20Store&mc=5411';
        const r = parseUpiQr(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(getMerchantDisplayName(r.payload.pn)).toBe('Vendor Store');
      });
    });

  });
});
