import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { updateProfile } from "./api/auth";
import { useOptionalAuth } from "./contexts/AuthContext";

export type Language = "en" | "ta" | "si";

const languageLocales: Record<Language, string> = {
  en: "en-LK",
  ta: "ta-LK",
  si: "si-LK",
};

const languageLabels: Record<Language, string> = {
  en: "English",
  ta: "தமிழ்",
  si: "සිංහල",
};

const translations = {
  en: {
    language: "Language",
    skipToContent: "Skip to content",
    openMenu: "Open menu",
    clearSearch: "Clear search",
    pagination: "Pagination",
    paginationPrevious: "Previous",
    paginationNext: "Next",
    paginationPageNumber: "Go to page {page}",
    paginationShowing: "Showing {start}–{end} of {total}",
    needHelp: "Need help?",
    announcementMessage: "Islandwide delivery on wholesale orders over Rs. 50,000",
    portalNavigation: "Portal navigation",
    searchOrders: "Search orders…",
    english: "English",
    tamil: "தமிழ்",
    sinhala: "සිංහල",
    loadingPortal: "Loading secure portal…",
    adminPortalTitle: "Administrator access",
    adminPortalMessage: "This portal is reserved for verified trade buyers. Your administrator workspace has moved to the dedicated Admin Console — continue there to manage orders, buyers and the catalog.",
    signIn: "Sign in",
    secureTradePortal: "ALPHA TRADE CENTRE - Secure Trade Portal",
    securePortal: "SECURE PORTAL",
    welcomeBack: "Welcome back",
    signInContinue: "Sign in to continue to your workspace.",
    businessEmail: "Business email",
    password: "Password",
    showPassword: "Show password",
    hidePassword: "Hide password",
    enterPassword: "Enter your password…",
    rememberMe: "Remember me",
    forgotPassword: "Forgot password?",
    signingIn: "Signing in…",
    signInToPortal: "Sign in to portal",
    createBuyerAccount: "Create buyer account",
    createAccount: "Create account",
    resetYourPassword: "Reset your password",
    creatingAccount: "Creating account…",
    sendingLink: "Sending link…",
    sendResetLink: "Send reset link",
    signInDesc: "Sign in with your business email and password to access your trade account.",
    verifyEmailDesc: "Verify your email before submitting your buyer profile.",
    resetEmailDesc: "We will send a secure, single-use link if the account exists.",
    backToSignIn: "Back to sign in",
    checkEmailVerifyNotice: "Check your email to verify your account, then return here to sign in.",
    passwordResetSentNotice: "If that email is registered, a password reset link will arrive shortly.",
    mobileNumber: "Mobile number",
    optionalEmail: "Email (optional)",
    emailOrMobile: "Email or mobile number",
    mobileVerification: "MOBILE VERIFICATION",
    verifyMobileNumber: "Verify your mobile number",
    mobileRegistrationDesc: "Register with a Sri Lankan mobile number. We will send a one-time verification code by SMS.",
    enterSmsOtp: "Enter the six-digit code sent to your mobile number.",
    smsResetDesc: "Enter the SMS code and choose a new password.",
    resetIdentifierDesc: "Enter your email or Sri Lankan mobile number to recover your account.",
    mobileSignInDesc: "Sign in with your mobile number or verified email and password.",
    otpSentTo: "A verification code was sent to {destination}.",
    otpSent: "A verification code was sent by SMS.",
    invalidMobileNumber: "Enter a valid Sri Lankan mobile number such as 0771234567.",
    authenticationFailed: "Authentication failed. Check your details and try again.",
    continue: "Continue",
    verifiedMobile: "Your verified mobile number will be used for this buyer account.",
    newMobileNumber: "New mobile number",
    mobileUpdated: "Your mobile number was verified and updated.",
    invalidOtp: "The verification code is invalid or expired.",
    notProvided: "Not provided",
    verified: "Verified",
    buyerRegistration: "BUYER REGISTRATION",
    completeTradeProfile: "Complete your trade profile",
    profileSetupDesc: "Your email is verified. Submit your business details for administrator approval.",
    alreadyRegistered: "Already registered?",
    switchingToSignIn: "Returning to sign in…",
    switchToSignInFailed: "Unable to return to sign in. Please try again.",
    submitting: "Submitting…",
    submitForApproval: "Submit for approval",
    approvalPendingTitle: "Approval is pending",
    accessUnavailableTitle: "Portal access is unavailable",
    approvalPendingDesc: "Your email and buyer profile are complete. An ALPHA TRADE CENTRE administrator will review the application and email you when access is approved.",
    accessUnavailableDesc: "Your portal account is currently unavailable. Contact an administrator if you believe this is incorrect.",
    passwordRecovery: "PASSWORD RECOVERY",
    chooseNewPassword: "Choose a new password",
    chooseNewPasswordDesc: "Use at least 12 characters and do not reuse an old password.",
    newPassword: "New password",
    confirmPassword: "Confirm password",
    updatePassword: "Update password",
    resetLinkMissingToken: "This reset link is missing its token.",
    passwordsDoNotMatch: "Passwords do not match.",
    resetLinkInvalid: "This reset link is invalid or expired.",
    passwordChangedSuccess: "Your password was changed. You can now return to sign in.",
    invalidCredentials: "Email or password is incorrect. Check your credentials and try again.",
    issuedCredentials: "Use the credentials issued by your ALPHA TRADE CENTRE administrator.",
    wholesaleMarketplace: "WHOLESALE MARKETPLACE",
    stockBusiness: "Stock your business.",
    growConfidence: "Grow with confidence.",
    marketplaceDesc: "Trusted products, transparent trade pricing, and reliable islandwide delivery — all in one place.",
    products: "Products",
    dispatch: "Dispatch",
    tradeBuyers: "Trade buyers",
    verifiedSuppliers: "Verified suppliers",
    qualityTrust: "Quality you can trust",
    categories: "Categories",
    allProducts: "All products",
    availability: "Availability",
    inStock: "In stock",
    specialOffers: "Special offers",
    freeDelivery: "Free islandwide delivery",
    overAmount: "On orders over {amount}",
    viewDeliveryPolicy: "View delivery policy",
    tradeCatalog: "TRADE CATALOG",
    matchingProducts: "{count} matching products",
    availableProducts: "{count} products available",
    sortBy: "Sort by",
    featured: "Featured",
    priceLowHigh: "Price: low to high",
    priceHighLow: "Price: high to low",
    filters: "Filters",
    clearFilters: "Clear filters",
    noProducts: "No products found",
    tryAnother: "Try another search or category.",
    loadMore: "Load more products ({count} remaining)",
    showingAll: "Showing all {count} available products.",
    favorite: "Favorite",
    viewDetails: "View details",
    viewImage: "View image",
    viewFullScreen: "View full screen",
    closeFullScreen: "Close full screen",
    imageCount: "Image {current} of {total}",
    add: "Add",
    decrease: "Decrease",
    addToCart: "Add to cart",
    perCase: "per case",
    cases: "cases",
    case: "case",
    minimumOrder: "Minimum order: {count} {unit}",
    yourOrder: "YOUR ORDER",
    shoppingCart: "Shopping cart",
    cartEmpty: "Your cart is empty",
    cartEmptyDesc: "Add wholesale products to start an order.",
    subtotal: "Subtotal",
    paymentSeparately: "Payment will be arranged separately after order submission.",
    submitOrder: "Submit order",
    orderSubmitted: "Order #{id} submitted successfully!",
    orderFailed: "Failed to submit order. Please try again.",
    productDetails: "PRODUCT DETAILS",
    productDescription: "Product description",
    productDescriptionText: "This wholesale product is sourced from verified suppliers and prepared for reliable business purchasing.",
    orderConfirmed: "Order confirmed",
    preparingOrder: "Preparing order",
    packingItems: "Warehouse is packing your items",
    outForDelivery: "Out for delivery",
    expectedTomorrow: "Expected tomorrow",
    delivered: "Delivered",
    close: "Close",
    closeTracking: "Close tracking",
    orderStatus: "ORDER STATUS",
    tracking: "Tracking #{id}",
    currentStatus: "CURRENT STATUS",
    trackingUnavailable: "Live carrier tracking details are not available for this order yet.",
    packageBreakdown: "Order package breakdown",
    totalOrder: "Total wholesale order: {count} cases.",
    account: "TRADE ACCOUNT",
    accountStatus: "ACCOUNT STATUS",
    systemAdministrator: "System administrator",
    systemAdmin: "System Admin",
    administrator: "Administrator",
    buyer: "Buyer",
    business: "Business",
    orders: "Orders",
    actions: "Actions",
    lastActive: "Last active",
    pending: "Pending",
    verifiedBuyer: "Verified trade buyer",
    role: "Role",
    status: "Status",
    contact: "Contact",
    closeProfile: "Close profile",
    logisticsTerms: "LOGISTICS TERMS",
    deliveryPolicy: "Delivery & shipping policy",
    islandwideLogistics: "Islandwide wholesale logistics",
    deliveryPolicyDesc: "We deliver to all 25 districts in Sri Lanka with reliable wholesale logistics.",
    freeDeliveryRule: "Free delivery: On wholesale orders exceeding Rs. 50,000.",
    metroDispatch: "Metro dispatch: 24 to 48 hours for Western & Central provinces.",
    outstationDispatch: "Outstation dispatch: 48 to 72 hours for Northern, Eastern & Southern provinces.",
    selfPickup: "Self-pickup: Central Warehouse pickup available on weekdays.",
    gotIt: "Got it",
    qualityGuarantee: "QUALITY GUARANTEE",
    supplierAssurance: "Verified supplier assurance",
    supplierAssuranceDesc: "Every brand listed on ALPHA TRADE CENTRE is verified through direct manufacturer contracts or authorized importers.",
    warehouseInspection: "Warehouse quality inspection",
    warehouseInspectionDesc: "Every batch undergoes a shelf-life check before dispatch.",
    damagedReplacement: "Damaged item replacement",
    damagedReplacementDesc: "Seven-day replacement or credit note for damaged goods.",
    batchTraceability: "Batch traceability",
    batchTraceabilityDesc: "Certified quality and compliance records are maintained.",
    notifications: "Notifications",
    adminAlerts: "ADMIN ALERTS",
    newApprovalRequests: "New approval requests",
    yourUpdates: "Your updates",
    noApprovalRequests: "No new approval requests.",
    reviewApprovals: "Review approvals",
    noOrderUpdates: "No order updates.",
    adminConsole: "ADMIN CONSOLE",
    allSystemsOperational: "All systems operational",
    catalog: "Catalog",
    dashboard: "Dashboard",
    controlCentre: "CONTROL CENTRE",
    superAdminMenu: "Super Admin navigation",
    elevatedSession: "Elevated session",
    secureOpsDesc: "Secure system administration and operational control.",
    searchUsers: "Search users",
    loadingUsers: "Loading users…",
    noUsersMatch: "No users match the current search.",
    mfa: "MFA",
    enabled: "Enabled",
    notEnrolled: "Not enrolled",
    profileRequired: "Profile required",
    logout: "Logout",
    searchProducts: "Search products…",
    item: "item",
    items: "items",
    buyerPortal: "BUYER PORTAL",
    overview: "Overview",
    myOrders: "My orders",
    savedProducts: "Saved products",
    reorderLists: "Reorder lists",
    activeTradeAccount: "Trade account active",
    buyerDashboard: "BUYER DASHBOARD",
    goodMorning: "Good morning, {name}",
    buyerDashboardDesc: "Here’s what’s happening with your trade account.",
    createNewOrder: "Create new order",
    recordedSpend: "Recorded spend",
    submittedOrders: "Submitted orders",
    ordersOnRecord: "Orders on record",
    inTransit: "In transit",
    estimatedArrival: "Estimated arrival within 48h",
    contactFinance: "Contact finance for payment terms",
    purchasing: "PURCHASING",
    monthlySpend: "Monthly spend",
    totalSpend: "Total spend",
    lastSixMonths: "Last six months",
    liveOrder: "LIVE ORDER",
    deliveryProgress: "Delivery progress",
    noDeliveries: "No deliveries yet",
    ordersWillAppear: "Your submitted orders will appear here.",
    orderHistory: "ORDER HISTORY",
    recentOrders: "Recent orders",
    viewAllOrders: "View all orders",
    order: "Order",
    date: "Date",
    amount: "Amount",
    noOrders: "No orders submitted yet.",
    noSavedProducts: "No saved products",
    saveProductsDesc: "Save products from the catalog when this feature is enabled for your account.",
    noReorderLists: "No reorder lists",
    reorderListsDesc: "Reorder lists will appear after they are saved.",
    adminDashboard: "ADMIN DASHBOARD",
    platformOverview: "Platform overview",
    platformOverviewDesc: "Monitor buyer activity, catalog health, and order flow.",
    lastUpdated: "Last updated",
    activeBuyers: "Active buyers",
    currentActiveAccounts: "Current active accounts",
    pendingApprovals: "Pending approvals",
    awaitingReview: "Awaiting review",
    totalOrders: "Total orders",
    grossValue: "{amount} gross value",
    inStockCount: "{count} in stock",
    retention: "RETENTION",
    buyerRetention: "Buyer retention",
    retentionDescription: "Percentage of buyers who placed at least one order in the given period.",
    healthy: "Healthy",
    approvals: "APPROVALS",
    pendingApprovalCount: "{count} pending approvals",
    updatedNow: "Updated now",
    userRetention: "USER RETENTION",
    buyerActivityMatrix: "Buyer activity matrix",
    buyerManagement: "Buyer management",
    buyerManagementDesc: "Review buyer applications, account health, and access status.",
    totalBuyers: "Total buyers",
    active: "Active",
    suspended: "Suspended",
    rejected: "Rejected",
    searchBuyers: "Search buyers…",
    filterByStatus: "Filter by status",
    loadingBuyers: "Loading buyers…",
    noBuyers: "No buyers found.",
    approve: "Approve",
    suspend: "Suspend",
    reactivate: "Reactivate",
    confirm: "Confirm",
    confirmAction: "Confirm action",
    confirmStatusChange: "Confirm status change",
    statusChangeWarning: "This changes the buyer’s portal access. Add a reason so the action can be audited.",
    reasonPlaceholder: "Explain this status change…",
    orderActionWarning: "This changes the order lifecycle and may affect fulfillment. Continue only if you have reviewed the order.",
    catalogManagement: "Catalog management",
    catalogManagementDesc: "Keep products, pricing, and stock information accurate for buyers.",
    searchCatalog: "Search catalog…",
    filterByCategory: "Filter by category",
    allCategories: "All categories",
    inStockOnly: "In stock only",
    newProduct: "NEW PRODUCT",
    addToCatalog: "Add to catalog",
    sku: "SKU",
    productName: "Product name",
    category: "Category",
    packSize: "Pack size",
    price: "Price (Rs.)",
    stock: "Stock",
    outOfStock: "Out of stock",
    cancel: "Cancel",
    saving: "Saving…",
    saveProduct: "Add product",
    noCatalogProducts: "No catalog products available.",
    unableLoad: "Unable to load portal data. Check your connection and try again.",
    unableLoadBuyers: "Unable to load buyers. Try again.",
    unableUpdateBuyer: "Unable to update buyer. Try again.",
    unableSaveProduct: "Unable to save product. Check the fields and try again.",
    quantity: "Quantity",
    orderManagement: "Order management",
    orderManagementDesc: "Review order activity and move each order through fulfillment.",
    loadingOrders: "Loading orders…",
    allStatuses: "All statuses",
    loadMoreOrders: "Load more orders",
    orderDetail: "ORDER DETAIL",
    deliveryAddress: "Delivery address",
    poReference: "PO reference",
    paymentTerms: "Payment terms",
    reject: "Reject",
    rejectReason: "Reason",
    fulfilled: "Fulfilled",
    saveFulfillment: "Save fulfillment",
    updateStatus: "Update status",
    shipment: "Shipment",
    carrier: "Carrier",
    trackingRef: "Tracking reference",
    recordShipment: "Record shipment",
    statusHistory: "STATUS HISTORY",
    businessProfile: "BUSINESS PROFILE",
    businessName: "Business name",
    contactName: "Contact name",
    phone: "Phone",
    district: "District",
    businessType: "Business type",
    saveProfile: "Save profile",
    profileSaved: "Profile saved.",
    signOutOtherSessions: "Sign out other sessions",
    sessionsRevoked: "Other sessions were revoked.",
    sessionsRevokeFailed: "Unable to revoke other sessions. Try again.",
    productImage: "Product image",
    loadingProductImages: "Loading attached images…",
    attachedImageCount: "Attached images: {count}",
    removeProductImage: "Remove product image {number}",
    unableLoadProductImages: "Unable to load all product images. The available images are shown.",
    uploadImage: "Upload image",
    uploading: "Uploading…",
    imageTooLarge: "Image too large (max 5MB)",
    invalidImageType: "Only JPEG, PNG, WebP allowed",
    remove: "Remove",
    superAdminPortal: "SUPER ADMIN PORTAL",
    superAdminAccess: "Super Admin access",
    superAdminVerification: "Super Admin verification",
    superAdminVerificationDesc: "Enter the six-digit code sent to your verified email address.",
    sendVerificationCode: "Send verification code",
    verifyAndContinue: "Verify and continue",
    secureVerification: "SECURE VERIFICATION",
    verifyYourIdentity: "Verify your identity",
    checkYourEmail: "Check your email",
    otpSentDesc: "Enter the 6-digit security code sent to your verified email address.",
    codeDeliveryAddress: "Security code delivery",
    codeSent: "Code sent",
    sendingCode: "Sending code…",
    verificationCode: "Verification code",
    verifyingCode: "Verifying code…",
    didNotReceiveCode: "Didn't receive the email?",
    resendCode: "Resend code",
    resendIn: "Resend in {seconds}s",
    otpExpiryNotice: "The code expires in 5 minutes and can only be used once.",
    secureSessionNotice: "Encrypted, session-bound verification",
    otpSendFailed: "We couldn't send the code. Check your connection and try again.",
    otpInvalid: "That code is invalid or expired. Request a new code and try again.",
    allUsers: "All users",
    auditLogs: "Audit logs",
    systemSettings: "System settings",
    systemHealth: "System health",
    emergencyActions: "Emergency actions",
    disableAccount: "Disable account",
    resetMfa: "Reset MFA",
    resetPassword: "Send password reset",
    revokeSessions: "Revoke sessions",
    promoteSuperAdmin: "Promote to Super Admin",
    demoteAdmin: "Demote to Admin",
    bulkUpdate: "Bulk update",
    maintenanceMode: "Buyer maintenance mode",
    saveSettings: "Save settings",
    healthDegraded: "System health is degraded",
    orderOverride: "Override order decision",
    superAdminReason: "Reason for this privileged action",
    refresh: "Refresh",
    tooManyProductImages: "You can upload up to 12 images per product.", unableSaveCategory: "Unable to save the category. Try again.", manageCategories: "Manage categories", selectCategory: "Select a category", productImages: "Product images", productImagesHint: "Upload up to 12 JPEG, PNG or WebP images. The first image is used as the catalog cover.", uploadImages: "Upload images", productImageNumber: "Product image {number}", primaryImage: "Primary", newCategory: "New category", categoryNamePlaceholder: "Enter category name", addCategory: "Add category", disabled: "Disabled", disable: "Disable", previousImage: "Previous product image", nextImage: "Next product image", editProduct: "EDIT PRODUCT", edit: "Edit", saveChanges: "Save changes", imageEnhancement: "AI image enhancement", imageEnhancementDesc: "Create a clean square product image while preserving the original.", enhanceImages: "Enhance images", retryEnhancements: "Retry failed images", queueingEnhancement: "Queueing…", loadingImageEnhancements: "Loading image status…", unableLoadImageEnhancements: "Unable to load image status. Try again.", unableQueueImageEnhancements: "Unable to queue image enhancement. Try again.", enhancementNotStarted: "Not started", enhancementQueued: "Queued", enhancementProcessing: "Processing", enhancementReady: "Ready", enhancementFailed: "Failed", enhancementPaused: "Paused",
    imageEnhancementControl: "Image enhancement control",
    manualImageEnhancementDesc: "Enhancement runs only when you select images and start it. Originals stay live until approval.",
    enhanceSelectedImages: "Enhance selected images",
    enhancementPendingApproval: "Awaiting approval",
    enhancementApproved: "Approved",
    enhancementRejected: "Rejected",
    originalImage: "Original",
    enhancedCandidate: "Enhanced candidate",
    approveEnhancedImage: "Approve image",
    rejectEnhancedImage: "Reject image",
    approveAllEnhancedImages: "Approve all",
    rejectAllEnhancedImages: "Reject all",
    unableReviewImageEnhancements: "Unable to review enhanced images. Refresh and try again.",
    reviewImageEnhancements: "Review enhanced images",
    imageEnhancementControlDesc: "Process new or existing catalog images asynchronously. Originals are always retained.",
    reprocessImageEnhancements: "Reprocess selected products",
    productIds: "Product IDs",
    productIdsPlaceholder: "Example: 101, 102, 103",
    productIdsHint: "Enter up to 100 product IDs separated by commas.",
    enterProductIds: "Enter at least one valid product ID.",
    lastEnhancementFailure: "Last processing failure",
    retryFailedMail: "Retry failed mail",
    saveImageEnhancementSettings: "Save enhancement settings",
    imageEnhancementEnabled: "Enable image enhancement",
    imageEnhancementEnabledDesc: "Allow explicitly selected images to be queued and processed.",
    imageEnhancementWorker: "Enable background worker",
    imageEnhancementWorkerDesc: "Allow the server to process queued images.",
    geminiModel: "Approved Gemini model",
    outputSize: "Output size",
    webpQuality: "WebP quality",
    maxRetries: "Maximum retries",
    enhancementPrompt: "Enhancement prompt",
    geminiApiKey: "Gemini API key",
    geminiApiKeyConfigured: "A key is already configured. Enter a new key only to rotate it.",
    geminiApiKeyPlaceholder: "Enter a Gemini API key",
    geminiApiKeyHint: "Write-only secret. It is encrypted on the server and never displayed or logged.",
  },
  ta: {
    mobileNumber: "கைபேசி எண்", optionalEmail: "மின்னஞ்சல் (விருப்பம்)", emailOrMobile: "மின்னஞ்சல் அல்லது கைபேசி எண்", mobileVerification: "கைபேசி சரிபார்ப்பு", verifyMobileNumber: "உங்கள் கைபேசி எண்ணைச் சரிபார்க்கவும்", mobileRegistrationDesc: "இலங்கை கைபேசி எண்ணுடன் பதிவு செய்யவும். SMS மூலம் ஒரு முறை குறியீடு அனுப்பப்படும்.", enterSmsOtp: "உங்கள் கைபேசிக்கு அனுப்பப்பட்ட ஆறு இலக்க குறியீட்டை உள்ளிடவும்.", smsResetDesc: "SMS குறியீட்டை உள்ளிட்டு புதிய கடவுச்சொல்லைத் தேர்ந்தெடுக்கவும்.", resetIdentifierDesc: "கணக்கை மீட்க மின்னஞ்சல் அல்லது இலங்கை கைபேசி எண்ணை உள்ளிடவும்.", mobileSignInDesc: "கைபேசி எண் அல்லது சரிபார்க்கப்பட்ட மின்னஞ்சல் மற்றும் கடவுச்சொல்லுடன் உள்நுழையவும்.", otpSentTo: "சரிபார்ப்பு குறியீடு {destination}க்கு அனுப்பப்பட்டது.", otpSent: "சரிபார்ப்பு குறியீடு SMS மூலம் அனுப்பப்பட்டது.", invalidMobileNumber: "0771234567 போன்ற செல்லுபடியாகும் இலங்கை கைபேசி எண்ணை உள்ளிடவும்.", authenticationFailed: "அங்கீகாரம் தோல்வியடைந்தது. விவரங்களைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.", continue: "தொடரவும்", verifiedMobile: "உங்கள் சரிபார்க்கப்பட்ட கைபேசி எண் இந்த வாங்குபவர் கணக்கிற்கு பயன்படுத்தப்படும்.", newMobileNumber: "புதிய கைபேசி எண்", mobileUpdated: "உங்கள் கைபேசி எண் சரிபார்க்கப்பட்டு புதுப்பிக்கப்பட்டது.", invalidOtp: "சரிபார்ப்பு குறியீடு தவறானது அல்லது காலாவதியானது.", notProvided: "வழங்கப்படவில்லை", verified: "சரிபார்க்கப்பட்டது",
    announcementMessage: "ரூ. 50,000க்கு மேற்பட்ட மொத்த ஆர்டர்களுக்கு தீவு முழுவதும் விநியோகம்.",
    pagination: "பக்க வழிசெலுத்தல்", paginationPrevious: "முந்தையது", paginationNext: "அடுத்தது", paginationPageNumber: "பக்கம் {page} செல்லவும்", paginationShowing: "{total} இல் {start}–{end} காட்டப்படுகிறது",
    portalNavigation: "போர்டல் வழிசெலுத்தல்",
    controlCentre: "கட்டுப்பாட்டு மையம்",
    superAdminMenu: "சூப்பர் நிர்வாகி வழிசெலுத்தல்",
    elevatedSession: "உயர்த்தப்பட்ட அமர்வு",
    secureOpsDesc: "பாதுகாப்பான அமைப்பு நிர்வாகம் மற்றும் செயல்பாட்டு கட்டுப்பாடு.",
    searchUsers: "பயனர்களைத் தேடவும்",
    loadingUsers: "பயனர்கள் ஏற்றப்படுகின்றனர்…",
    noUsersMatch: "தற்போதைய தேடலுக்கு பயனர்கள் இல்லை.",
    mfa: "MFA",
    enabled: "இயக்கப்பட்டது",
    notEnrolled: "பதிவு செய்யப்படவில்லை",
    profileRequired: "சுயவிவரம் தேவை",
    imageEnhancementControl: "பட மேம்பாட்டுக் கட்டுப்பாடு",
    manualImageEnhancementDesc: "நீங்கள் படங்களைத் தேர்ந்தெடுத்து தொடங்கும்போது மட்டுமே மேம்பாடு இயங்கும். அங்கீகாரம் வரை அசல் படங்கள் பயன்படுத்தப்படும்.",
    enhanceSelectedImages: "தேர்ந்தெடுத்த படங்களை மேம்படுத்தவும்",
    enhancementPendingApproval: "அங்கீகாரத்திற்காக காத்திருக்கிறது",
    enhancementApproved: "அங்கீகரிக்கப்பட்டது",
    enhancementRejected: "நிராகரிக்கப்பட்டது",
    originalImage: "அசல்",
    enhancedCandidate: "மேம்படுத்தப்பட்ட மாதிரி",
    approveEnhancedImage: "படத்தை அங்கீகரிக்கவும்",
    rejectEnhancedImage: "படத்தை நிராகரிக்கவும்",
    approveAllEnhancedImages: "அனைத்தையும் அங்கீகரிக்கவும்",
    rejectAllEnhancedImages: "அனைத்தையும் நிராகரிக்கவும்",
    unableReviewImageEnhancements: "மேம்படுத்தப்பட்ட படங்களை மதிப்பாய்வு செய்ய முடியவில்லை. புதுப்பித்து மீண்டும் முயற்சிக்கவும்.",
    reviewImageEnhancements: "மேம்படுத்தப்பட்ட படங்களை மதிப்பாய்வு செய்யவும்",
    imageEnhancementControlDesc: "புதிய அல்லது ஏற்கனவே உள்ள பட்டியல் படங்களை அசல் படங்களைப் பாதுகாத்து செயலாக்கவும்.",
    reprocessImageEnhancements: "தேர்ந்தெடுத்த தயாரிப்புகளை மீண்டும் செயலாக்கவும்",
    productIds: "தயாரிப்பு அடையாளங்கள்",
    productIdsPlaceholder: "உதாரணம்: 101, 102, 103",
    productIdsHint: "காற்புள்ளியால் பிரிக்கப்பட்ட அதிகபட்சம் 100 தயாரிப்பு அடையாளங்களை உள்ளிடவும்.",
    enterProductIds: "குறைந்தது ஒரு சரியான தயாரிப்பு அடையாளத்தை உள்ளிடவும்.",
    lastEnhancementFailure: "கடைசி செயலாக்கத் தோல்வி",
    retryFailedMail: "தோல்வியடைந்த மின்னஞ்சலை மீண்டும் முயற்சி",
    saveImageEnhancementSettings: "பட மேம்பாட்டு அமைப்புகளைச் சேமிக்கவும்",
    imageEnhancementEnabled: "பட மேம்பாட்டை இயக்கவும்",
    imageEnhancementEnabledDesc: "வெளிப்படையாகத் தேர்ந்தெடுத்த படங்களை வரிசைப்படுத்தி செயலாக்க அனுமதிக்கவும்.",
    imageEnhancementWorker: "பின்னணி பணியாளரை இயக்கவும்",
    imageEnhancementWorkerDesc: "வரிசைப்படுத்தப்பட்ட படங்களை சேவையகம் செயலாக்க அனுமதிக்கவும்.",
    geminiModel: "அங்கீகரிக்கப்பட்ட Gemini மாதிரி",
    outputSize: "வெளியீட்டு அளவு",
    webpQuality: "WebP தரம்",
    maxRetries: "அதிகபட்ச மீண்டும் முயற்சிகள்",
    enhancementPrompt: "மேம்பாட்டு அறிவுறுத்தல்",
    geminiApiKey: "Gemini API விசை",
    geminiApiKeyConfigured: "விசை ஏற்கனவே அமைக்கப்பட்டுள்ளது. மாற்றுவதற்கு மட்டும் புதிய விசையை உள்ளிடவும்.",
    geminiApiKeyPlaceholder: "Gemini API விசையை உள்ளிடவும்",
    geminiApiKeyHint: "எழுத மட்டும் அனுமதிக்கப்படும் ரகசியம். சேவையகத்தில் குறியாக்கப்பட்டு காட்சிப்படுத்தப்படவோ பதிவு செய்யப்படவோாது.",
    showPassword: "கடவுச்சொல்லைக் காட்டு", hidePassword: "கடவுச்சொல்லை மறை",
    language: "மொழி", adminPortalTitle: "நிர்வாகி அணுகல்", adminPortalMessage: "இந்த போர்டல் சரிபார்க்கப்பட்ட வர்த்தக வாங்குபவர்களுக்கு மட்டுமே. உங்கள் நிர்வாக பணியிடம் தனி நிர்வாக கன்சோலுக்கு மாற்றப்பட்டுள்ளது — ஆர்டர்கள், வாங்குபவர்கள் மற்றும் பட்டியலை நிர்வகிக்க அங்கு தொடரவும்.", english: "English", tamil: "தமிழ்", sinhala: "සිංහල", loadingPortal: "பாதுகாப்பான போர்டல் ஏற்றப்படுகிறது…", signIn: "உள்நுழை", wholesaleSimplified: "மொத்த விற்பனை, எளிமையாக்கப்பட்டது", onePlatform: "ஒரே தளம்.", twoPowerfulViews: "இரண்டு சக்திவாய்ந்த பார்வைகள்.", loginStory: "சரிபார்க்கப்பட்ட வணிக வாங்குபவராக கொள்முதலை நிர்வகிக்கவும் அல்லது நிர்வாகியாக முழு சந்தையையும் மேற்பார்வையிடவும்.", buyerWorkspace: "வாங்குபவர் பணியிடம்", buyerWorkspaceDesc: "ஆர்டர்கள், விநியோகங்கள் மற்றும் கொள்முதல் வரலாறு", adminCommandCenter: "நிர்வாக கட்டுப்பாட்டு மையம்", adminCommandCenterDesc: "தக்கவைப்பு, ஒப்புதல்கள், பட்டியல் மற்றும் செயல்பாட்டு தகவல்கள்", secureTradePortal: "ALPHA TRADE CENTRE - பாதுகாப்பான வர்த்தக போர்டல்", securePortal: "பாதுகாப்பான போர்டல்", welcomeBack: "மீண்டும் வரவேற்கிறோம்", signInContinue: "உங்கள் பணியிடத்திற்குத் தொடர உள்நுழையவும்.", businessEmail: "வணிக மின்னஞ்சல்", password: "கடவுச்சொல்", enterPassword: "கடவுச்சொல்லை உள்ளிடவும்…", rememberMe: "என்னை நினைவில் வைத்துக்கொள்", forgotPassword: "கடவுச்சொல் மறந்துவிட்டதா?", signingIn: "உள்நுழைகிறது…", signInToPortal: "போர்டலில் உள்நுழை", invalidCredentials: "மின்னஞ்சல் அல்லது கடவுச்சொல் தவறாக உள்ளது. சரிபார்த்து மீண்டும் முயற்சிக்கவும்.", issuedCredentials: "ALPHA TRADE CENTRE நிர்வாகி வழங்கிய உள்நுழைவு தகவலைப் பயன்படுத்தவும்.", wholesaleMarketplace: "மொத்த விற்பனை சந்தை", stockBusiness: "உங்கள் வணிகத்தை நிரப்புங்கள்.", growConfidence: "நம்பிக்கையுடன் வளருங்கள்.", marketplaceDesc: "நம்பகமான தயாரிப்புகள், வெளிப்படையான விலைகள் மற்றும் தீவு முழுவதும் விநியோகம் — அனைத்தும் ஒரே இடத்தில்.", products: "தயாரிப்புகள்", dispatch: "அனுப்புதல்", tradeBuyers: "வணிக வாங்குபவர்கள்", verifiedSuppliers: "சரிபார்க்கப்பட்ட வழங்குநர்கள்", qualityTrust: "நம்பக்கூடிய தரம்", categories: "வகைகள்", allProducts: "அனைத்து தயாரிப்புகள்", availability: "கிடைக்கும் நிலை", inStock: "கையிருப்பில்", specialOffers: "சிறப்பு சலுகைகள்", freeDelivery: "தீவு முழுவதும் இலவச விநியோகம்", overAmount: "{amount} க்கும் அதிகமான ஆர்டர்களுக்கு", viewDeliveryPolicy: "விநியோக கொள்கையைப் பார்க்கவும்", tradeCatalog: "வர்த்தக பட்டியல்", matchingProducts: "{count} பொருத்தமான தயாரிப்புகள்", availableProducts: "{count} தயாரிப்புகள் கிடைக்கின்றன", sortBy: "வரிசைப்படுத்து", featured: "சிறப்பு", priceLowHigh: "விலை: குறைவிலிருந்து அதிகம்", priceHighLow: "விலை: அதிகத்திலிருந்து குறைவு", filters: "வடிகட்டிகள்", clearFilters: "வடிகட்டிகளை அழிக்கவும்", noProducts: "தயாரிப்புகள் இல்லை", tryAnother: "வேறு தேடல் அல்லது வகையை முயற்சிக்கவும்.", loadMore: "மேலும் தயாரிப்புகளை ஏற்றவும் ({count} மீதம்)", showingAll: "கிடைக்கும் {count} தயாரிப்புகளும் காட்டப்படுகின்றன.", favorite: "விருப்பம்", add: "சேர்", addToCart: "கூடையில் சேர்", perCase: "ஒரு பெட்டிக்கு", cases: "பெட்டிகள்", case: "பெட்டி", minimumOrder: "குறைந்தபட்ச ஆர்டர்: {count} {unit}", yourOrder: "உங்கள் ஆர்டர்", shoppingCart: "ஷாப்பிங் கூடை", cartEmpty: "உங்கள் கூடை காலியாக உள்ளது", cartEmptyDesc: "ஆர்டரைத் தொடங்க மொத்த தயாரிப்புகளைச் சேர்க்கவும்.", subtotal: "மொத்த இடைக்கணக்கு", paymentSeparately: "ஆர்டர் சமர்ப்பித்த பின் பணம் தனியாக ஏற்பாடு செய்யப்படும்.", submitOrder: "ஆர்டரை சமர்ப்பிக்கவும்", orderSubmitted: "ஆர்டர் #{id} வெற்றிகரமாக சமர்ப்பிக்கப்பட்டது!", orderFailed: "ஆர்டரை சமர்ப்பிக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.", productDetails: "தயாரிப்பு விவரங்கள்", productDescription: "தயாரிப்பு விளக்கம்", productDescriptionText: "இந்த மொத்த தயாரிப்பு சரிபார்க்கப்பட்ட வழங்குநர்களிடமிருந்து பெறப்படுகிறது.", orderConfirmed: "ஆர்டர் உறுதி செய்யப்பட்டது", preparingOrder: "ஆர்டர் தயாராகிறது", packingItems: "கிடங்கு உங்கள் பொருட்களைப் பொதி செய்கிறது", outForDelivery: "விநியோகத்திற்கு வெளியே", expectedTomorrow: "நாளை எதிர்பார்க்கப்படுகிறது", delivered: "வழங்கப்பட்டது", close: "மூடு", closeTracking: "கண்காணிப்பை மூடு", orderStatus: "ஆர்டர் நிலை", tracking: "கண்காணிப்பு #{id}", currentStatus: "தற்போதைய நிலை", trackingUnavailable: "இந்த ஆர்டருக்கான நேரடி கேரியர் தகவல் இன்னும் கிடைக்கவில்லை.", packageBreakdown: "ஆர்டர் தொகுப்பு விவரம்", totalOrder: "மொத்த மொத்த ஆர்டர்: {count} பெட்டிகள்.", account: "வர்த்தக கணக்கு", accountStatus: "கணக்கு நிலை", systemAdministrator: "கணினி நிர்வாகி", verifiedBuyer: "சரிபார்க்கப்பட்ட வணிக வாங்குபவர்", role: "பங்கு", status: "நிலை", contact: "தொடர்பு", closeProfile: "சுயவிவரத்தை மூடு", logisticsTerms: "தளவாட விதிமுறைகள்", deliveryPolicy: "விநியோகம் மற்றும் கப்பல் கொள்கை", islandwideLogistics: "தீவு முழுவதும் மொத்த தளவாடம்", deliveryPolicyDesc: "இலங்கையின் 25 மாவட்டங்களுக்கும் நம்பகமான மொத்த விநியோகம் செய்கிறோம்.", freeDeliveryRule: "இலவச விநியோகம்: ரூ. 50,000-ஐ மீறும் மொத்த ஆர்டர்களுக்கு.", metroDispatch: "மெட்ரோ அனுப்புதல்: மேற்கு மற்றும் மத்திய மாகாணங்களுக்கு 24 முதல் 48 மணி நேரம்.", outstationDispatch: "வெளிமாவட்ட அனுப்புதல்: 48 முதல் 72 மணி நேரம்.", selfPickup: "சுய சேகரிப்பு: வார நாட்களில் மத்திய கிடங்கில் சேகரிக்கலாம்.", gotIt: "சரி", qualityGuarantee: "தர உத்தரவாதம்", supplierAssurance: "சரிபார்க்கப்பட்ட வழங்குநர் உறுதி", supplierAssuranceDesc: "ALPHA TRADE CENTRE பட்டியலிலுள்ள ஒவ்வொரு பிராண்டும் சரிபார்க்கப்படுகிறது.", warehouseInspection: "கிடங்கு தர ஆய்வு", warehouseInspectionDesc: "ஒவ்வொரு தொகுதியும் அனுப்புவதற்கு முன் பரிசோதிக்கப்படுகிறது.", damagedReplacement: "சேதமான பொருள் மாற்றம்", damagedReplacementDesc: "சேதமான பொருட்களுக்கு ஏழு நாள் மாற்றம் அல்லது கடன் குறிப்பு.", batchTraceability: "தொகுதி கண்காணிப்பு", batchTraceabilityDesc: "தர மற்றும் இணக்கப் பதிவுகள் பராமரிக்கப்படுகின்றன.", notifications: "அறிவிப்புகள்", adminAlerts: "நிர்வாக எச்சரிக்கைகள்", newApprovalRequests: "புதிய ஒப்புதல் கோரிக்கைகள்", yourUpdates: "உங்கள் புதுப்பிப்புகள்", noApprovalRequests: "புதிய ஒப்புதல் கோரிக்கைகள் இல்லை.", reviewApprovals: "ஒப்புதல்களைப் பார்வையிடவும்", noOrderUpdates: "ஆர்டர் புதுப்பிப்புகள் இல்லை.", adminConsole: "நிர்வாக கன்சோல்", allSystemsOperational: "அனைத்து அமைப்புகளும் இயங்குகின்றன", catalog: "பட்டியல்", dashboard: "டாஷ்போர்டு", logout: "வெளியேறு", searchProducts: "தயாரிப்புகளைத் தேடுங்கள்…", item: "பொருள்", items: "பொருட்கள்", buyerPortal: "வாங்குபவர் போர்டல்", overview: "கண்ணோட்டம்", myOrders: "எனது ஆர்டர்கள்", savedProducts: "சேமித்த தயாரிப்புகள்", reorderLists: "மறுஆர்டர் பட்டியல்கள்", activeTradeAccount: "வர்த்தக கணக்கு செயலில்", buyerDashboard: "வாங்குபவர் டாஷ்போர்டு", goodMorning: "காலை வணக்கம், {name}", buyerDashboardDesc: "உங்கள் வர்த்தக கணக்கில் நடப்பவை இங்கே.", createNewOrder: "புதிய ஆர்டரை உருவாக்கவும்", recordedSpend: "பதிவான செலவு", submittedOrders: "சமர்ப்பிக்கப்பட்ட ஆர்டர்கள்", ordersOnRecord: "பதிவிலுள்ள ஆர்டர்கள்", inTransit: "பயணத்தில்", estimatedArrival: "48 மணி நேரத்திற்குள் வருகை", buyerAccountStatus: "கணக்கு நிலை", contactFinance: "கட்டண விதிமுறைகளுக்கு நிதிப் பிரிவைத் தொடர்புகொள்ளவும்", purchasing: "கொள்முதல்", monthlySpend: "மாதச் செலவு", totalSpend: "மொத்த செலவு", lastSixMonths: "கடந்த ஆறு மாதங்கள்", liveOrder: "நேரடி ஆர்டர்", deliveryProgress: "விநியோக முன்னேற்றம்", noDeliveries: "விநியோகங்கள் இல்லை", ordersWillAppear: "உங்கள் சமர்ப்பித்த ஆர்டர்கள் இங்கே தோன்றும்.", orderHistory: "ஆர்டர் வரலாறு", recentOrders: "சமீபத்திய ஆர்டர்கள்", viewAllOrders: "அனைத்து ஆர்டர்களையும் பார்க்கவும்", order: "ஆர்டர்", date: "தேதி", amount: "தொகை", noOrders: "இன்னும் ஆர்டர்கள் சமர்ப்பிக்கப்படவில்லை.", noSavedProducts: "சேமித்த தயாரிப்புகள் இல்லை", saveProductsDesc: "இந்த அம்சம் உங்கள் கணக்கில் கிடைக்கும் போது பட்டியலிலிருந்து தயாரிப்புகளைச் சேமிக்கலாம்.", noReorderLists: "மறுஆர்டர் பட்டியல்கள் இல்லை", reorderListsDesc: "சேமித்த பின் மறுஆர்டர் பட்டியல்கள் தோன்றும்.", adminDashboard: "நிர்வாக டாஷ்போர்டு", platformOverview: "தள கண்ணோட்டம்", platformOverviewDesc: "வாங்குபவர் செயல்பாடு, பட்டியல் நிலை மற்றும் ஆர்டர் ஓட்டத்தை கண்காணிக்கவும்.", lastUpdated: "கடைசியாக புதுப்பிக்கப்பட்டது", activeBuyers: "செயலில் உள்ள வாங்குபவர்கள்", currentActiveAccounts: "தற்போதைய செயலில் உள்ள கணக்குகள்", pendingApprovals: "நிலுவை ஒப்புதல்கள்", awaitingReview: "மதிப்பாய்வுக்காக காத்திருக்கிறது", totalOrders: "மொத்த ஆர்டர்கள்", grossValue: "{amount} மொத்த மதிப்பு", inStockCount: "{count} கையிருப்பில்", retention: "தக்கவைப்பு", buyerRetention: "வாங்குபவர் தக்கவைப்பு", retentionDescription: "கொடுக்கப்பட்ட காலத்தில் குறைந்தது ஒரு ஆர்டரை வைத்த வாங்குபவர்களின் சதவீதம்.", healthy: "நல்ல நிலை", approvals: "ஒப்புதல்கள்", pendingApprovalCount: "{count} ஒப்புதல்கள் நிலுவையில்", updatedNow: "இப்போது புதுப்பிக்கப்பட்டது", userRetention: "பயனர் தக்கவைப்பு", buyerActivityMatrix: "வாங்குபவர் செயல்பாட்டு அட்டவணை", buyerManagement: "வாங்குபவர் மேலாண்மை", totalBuyers: "மொத்த வாங்குபவர்கள்", active: "செயலில்", searchBuyers: "வாங்குபவர்களைத் தேடுங்கள்…", loadingBuyers: "வாங்குபவர்கள் ஏற்றப்படுகின்றனர்…", noBuyers: "வாங்குபவர்கள் இல்லை.", approve: "ஒப்புதல்", catalogManagement: "பட்டியல் மேலாண்மை", newProduct: "புதிய தயாரிப்பு", addToCatalog: "பட்டியலில் சேர்", sku: "SKU", productName: "தயாரிப்பு பெயர்", category: "வகை", packSize: "பொதி அளவு", price: "விலை (ரூ.)", stock: "கையிருப்பு", outOfStock: "கையிருப்பில் இல்லை", cancel: "ரத்து", saving: "சேமிக்கிறது…", saveProduct: "தயாரிப்பைச் சேர்", noCatalogProducts: "பட்டியல் தயாரிப்புகள் இல்லை.", unableLoad: "போர்டல் தரவை ஏற்ற முடியவில்லை. இணைப்பைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.", unableLoadBuyers: "வாங்குபவர்களை ஏற்ற முடியவில்லை. மீண்டும் முயற்சிக்கவும்.", unableUpdateBuyer: "வாங்குபவரை புதுப்பிக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.", unableSaveProduct: "தயாரிப்பைச் சேமிக்க முடியவில்லை. புலங்களைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.", quantity: "அளவு", orderManagement: "ஆர்டர் மேலாண்மை", loadingOrders: "ஆர்டர்கள் ஏற்றப்படுகின்றன…", allStatuses: "அனைத்து நிலைகளும்", loadMoreOrders: "மேலும் ஆர்டர்களை ஏற்றவும்", orderDetail: "ஆர்டர் விவரம்", deliveryAddress: "விநியோக முகவரி", poReference: "PO குறிப்பு", paymentTerms: "கட்டண விதிமுறைகள்", reject: "நிராகரி", rejectReason: "காரணம்", fulfilled: "நிறைவேற்றப்பட்டது", saveFulfillment: "நிறைவேற்றலை சேமி", updateStatus: "நிலையை புதுப்பி", shipment: "அனுப்புதல்", carrier: "கேரியர்", trackingRef: "கண்காணிப்பு குறிப்பு", recordShipment: "அனுப்புதலை பதிவு செய்", statusHistory: "நிலை வரலாறு", businessProfile: "வணிக சுயவிவரம்", businessName: "வணிக பெயர்", contactName: "தொடர்பு நபர்", phone: "தொலைபேசி", district: "மாவட்டம்", businessType: "வணிக வகை", saveProfile: "சுயவிவரத்தை சேமி", profileSaved: "சுயவிவரம் சேமிக்கப்பட்டது.",
  },
  si: {
    mobileNumber: "ජංගම දුරකථන අංකය", optionalEmail: "විද්‍යුත් තැපෑල (විකල්ප)", emailOrMobile: "විද්‍යුත් තැපෑල හෝ ජංගම අංකය", mobileVerification: "ජංගම අංක සත්‍යාපනය", verifyMobileNumber: "ඔබගේ ජංගම අංකය තහවුරු කරන්න", mobileRegistrationDesc: "ශ්‍රී ලංකා ජංගම අංකයකින් ලියාපදිංචි වන්න. එක් වරක් භාවිත කේතයක් SMS මඟින් යවනු ලැබේ.", enterSmsOtp: "ඔබගේ ජංගම දුරකථනයට යැවූ අංක හයක කේතය ඇතුළත් කරන්න.", smsResetDesc: "SMS කේතය ඇතුළත් කර නව මුරපදයක් තෝරන්න.", resetIdentifierDesc: "ගිණුම නැවත ලබාගැනීමට විද්‍යුත් තැපෑල හෝ ශ්‍රී ලංකා ජංගම අංකය ඇතුළත් කරන්න.", mobileSignInDesc: "ජංගම අංකය හෝ තහවුරු කළ විද්‍යුත් තැපෑල සහ මුරපදය භාවිතයෙන් පිවිසෙන්න.", otpSentTo: "සත්‍යාපන කේතයක් {destination} වෙත යවන ලදී.", otpSent: "සත්‍යාපන කේතයක් SMS මඟින් යවන ලදී.", invalidMobileNumber: "0771234567 වැනි වලංගු ශ්‍රී ලංකා ජංගම අංකයක් ඇතුළත් කරන්න.", authenticationFailed: "සත්‍යාපනය අසාර්ථකයි. විස්තර පරීක්ෂා කර නැවත උත්සාහ කරන්න.", continue: "ඉදිරියට", verifiedMobile: "ඔබගේ තහවුරු කළ ජංගම අංකය මෙම ගැනුම්කරු ගිණුම සඳහා භාවිත වේ.", newMobileNumber: "නව ජංගම අංකය", mobileUpdated: "ඔබගේ ජංගම අංකය තහවුරු කර යාවත්කාලීන කරන ලදී.", invalidOtp: "සත්‍යාපන කේතය වැරදි හෝ කල් ඉකුත් වී ඇත.", notProvided: "ලබා දී නැත", verified: "තහවුරු කළ",
    announcementMessage: "රු. 50,000ට වැඩි තොග ඇණවුම් සඳහා දිවයින පුරා බෙදාහැරීම.",
    pagination: "පිටු සංචාලනය", paginationPrevious: "පෙර", paginationNext: "ඊළඟ", paginationPageNumber: "පිටුව {page} වෙත යන්න", paginationShowing: "{total} න් {start}–{end} පෙන්වයි",
    portalNavigation: "පෝර්ටල් සංචාලනය",
    controlCentre: "පාලන මධ්‍යස්ථානය",
    superAdminMenu: "සුපිරි පරිපාලක සංචාලනය",
    elevatedSession: "උසස් කළ සැසිය",
    secureOpsDesc: "ආරක්ෂිත පද්ධති පරිපාලනය සහ මෙහෙයුම් පාලනය.",
    searchUsers: "පරිශීලකයන් සොයන්න",
    loadingUsers: "පරිශීලකයන් පූරණය වෙමින්…",
    noUsersMatch: "වත්මන් සෙවුමට පරිශීලකයන් නොමැත.",
    mfa: "MFA",
    enabled: "සක්‍රීයයි",
    notEnrolled: "ලියාපදිංචි වී නැත",
    profileRequired: "පැතිකඩ අවශ්‍යයි",
    imageEnhancementControl: "පින්තූර වැඩිදියුණු කිරීමේ පාලනය",
    manualImageEnhancementDesc: "ඔබ පින්තූර තෝරා ආරම්භ කළ විට පමණක් වැඩිදියුණු කිරීම සිදු වේ. අනුමැතිය තෙක් මුල් පින්තූර භාවිත වේ.",
    enhanceSelectedImages: "තෝරාගත් පින්තූර වැඩිදියුණු කරන්න",
    enhancementPendingApproval: "අනුමැතිය බලාපොරොත්තුවෙන්",
    enhancementApproved: "අනුමතයි",
    enhancementRejected: "ප්‍රතික්ෂේපිතයි",
    originalImage: "මුල් පින්තූරය",
    enhancedCandidate: "වැඩිදියුණු කළ යෝජිත පින්තූරය",
    approveEnhancedImage: "පින්තූරය අනුමත කරන්න",
    rejectEnhancedImage: "පින්තූරය ප්‍රතික්ෂේප කරන්න",
    approveAllEnhancedImages: "සියල්ල අනුමත කරන්න",
    rejectAllEnhancedImages: "සියල්ල ප්‍රතික්ෂේප කරන්න",
    unableReviewImageEnhancements: "වැඩිදියුණු කළ පින්තූර සමාලෝචනය කළ නොහැක. නැවුම් කර නැවත උත්සාහ කරන්න.",
    reviewImageEnhancements: "වැඩිදියුණු කළ පින්තූර සමාලෝචනය කරන්න",
    imageEnhancementControlDesc: "මුල් පින්තූර සුරකිමින් නව හෝ පවතින නාමාවලි පින්තූර අසමමුහුර්තව සකසන්න.",
    reprocessImageEnhancements: "තෝරාගත් නිෂ්පාදන නැවත සකසන්න",
    productIds: "නිෂ්පාදන හැඳුනුම්",
    productIdsPlaceholder: "උදාහරණය: 101, 102, 103",
    productIdsHint: "කොමාවලින් වෙන් කළ නිෂ්පාදන හැඳුනුම් 100ක් දක්වා ඇතුළත් කරන්න.",
    enterProductIds: "අවම වශයෙන් වලංගු නිෂ්පාදන හැඳුනුමක් ඇතුළත් කරන්න.",
    lastEnhancementFailure: "අවසන් සැකසුම් අසාර්ථකත්වය",
    retryFailedMail: "අසාර්ථක තැපෑල නැවත උත්සාහ කරන්න",
    saveImageEnhancementSettings: "පින්තූර වැඩිදියුණු කිරීමේ සැකසුම් සුරකින්න",
    imageEnhancementEnabled: "පින්තූර වැඩිදියුණු කිරීම සක්‍රීය කරන්න",
    imageEnhancementEnabledDesc: "පැහැදිලිව තෝරාගත් පින්තූර පෝලිම්ගත කර සැකසීමට ඉඩ දෙන්න.",
    imageEnhancementWorker: "පසුබිම් සේවකයා සක්‍රීය කරන්න",
    imageEnhancementWorkerDesc: "පෝලිම්ගත පින්තූර සැකසීමට සේවාදායකයට ඉඩ දෙන්න.",
    geminiModel: "අනුමත Gemini ආකෘතිය",
    outputSize: "ප්‍රතිදාන ප්‍රමාණය",
    webpQuality: "WebP ගුණාත්මකභාවය",
    maxRetries: "උපරිම නැවත උත්සාහ",
    enhancementPrompt: "වැඩිදියුණු කිරීමේ උපදෙස්",
    geminiApiKey: "Gemini API යතුර",
    geminiApiKeyConfigured: "යතුරක් දැනටමත් සකසා ඇත. එය මාරු කිරීමට පමණක් නව යතුරක් ඇතුළත් කරන්න.",
    geminiApiKeyPlaceholder: "Gemini API යතුර ඇතුළත් කරන්න",
    geminiApiKeyHint: "ලිවීමට පමණක් ඇති රහසකි. සේවාදායකයේ සංකේතනය කර කිසිදා පෙන්වීම හෝ ලොග් කිරීම නොකරයි.",
    showPassword: "මුරපදය පෙන්වන්න", hidePassword: "මුරපදය සඟවන්න",
    language: "භාෂාව", adminPortalTitle: "පරිපාලක ප්‍රවේශය", adminPortalMessage: "මෙම පෝර්ටලය තහවුරු කළ වෙළඳ ගැනුම්කරුවන් සඳහා පමණි. ඔබේ පරිපාලක කාර්ය අවකාශය කැපවූ පරිපාලන කොන්සෝලයට ගෙන ගොස් ඇත — ඇණවුම්, ගැනුම්කරුවන් සහ නාමාවලිය කළමනාකරණය කිරීමට එහි ඉදිරියට යන්න.", english: "English", tamil: "தமிழ்", sinhala: "සිංහල", loadingPortal: "ආරක්ෂිත පෝර්ටලය පූරණය වෙමින්…", signIn: "පිවිසෙන්න", wholesaleSimplified: "තොග වෙළඳාම, සරලයි", onePlatform: "එක් වේදිකාවක්.", twoPowerfulViews: "බලවත් දර්ශන දෙකක්.", loginStory: "තහවුරු කළ වෙළඳ ගැනුම්කරුවෙකු ලෙස මිලදී ගැනීම් කළමනාකරණය කරන්න හෝ පරිපාලකයෙකු ලෙස සම්පූර්ණ වෙළඳපොළ නිරීක්ෂණය කරන්න.", buyerWorkspace: "ගැනුම්කරු වැඩබිම", buyerWorkspaceDesc: "ඇණවුම්, බෙදාහැරීම් සහ මිලදී ගැනීම් ඉතිහාසය", adminCommandCenter: "පරිපාලන පාලන මධ්‍යස්ථානය", adminCommandCenterDesc: "රඳවාගැනීම්, අනුමැතිය, නාමාවලිය සහ මෙහෙයුම් තොරතුරු", secureTradePortal: "ALPHA TRADE CENTRE - ආරක්ෂිත වෙළඳ පෝර්ටලය", securePortal: "ආරක්ෂිත පෝර්ටලය", welcomeBack: "නැවත සාදරයෙන් පිළිගනිමු", signInContinue: "ඔබේ වැඩබිමට යාමට පිවිසෙන්න.", businessEmail: "ව්‍යාපාරික විද්‍යුත් තැපෑල", password: "මුරපදය", enterPassword: "මුරපදය ඇතුළත් කරන්න…", rememberMe: "මාව මතක තබාගන්න", forgotPassword: "මුරපදය අමතකද?", signingIn: "පිවිසෙමින්…", signInToPortal: "පෝර්ටලයට පිවිසෙන්න", invalidCredentials: "විද්‍යුත් තැපෑල හෝ මුරපදය වැරදියි. නැවත උත්සාහ කරන්න.", issuedCredentials: "ALPHA TRADE CENTRE පරිපාලකයා ලබාදුන් තොරතුරු භාවිත කරන්න.", wholesaleMarketplace: "තොග වෙළඳපොළ", stockBusiness: "ඔබේ ව්‍යාපාරය සන්නද්ධ කරන්න.", growConfidence: "විශ්වාසයෙන් වර්ධනය වන්න.", marketplaceDesc: "විශ්වාසදායී නිෂ්පාදන, පැහැදිලි මිල ගණන් සහ දිවයින පුරා බෙදාහැරීම — සියල්ල එකම තැනක.", products: "නිෂ්පාදන", dispatch: "යැවීම", tradeBuyers: "වෙළඳ ගැනුම්කරුවන්", verifiedSuppliers: "තහවුරු කළ සැපයුම්කරුවන්", qualityTrust: "විශ්වාස කළ හැකි ගුණාත්මකභාවය", categories: "ප්‍රවර්ග", allProducts: "සියලු නිෂ්පාදන", availability: "ලබාගත හැකි බව", inStock: "තොගයේ ඇත", specialOffers: "විශේෂ දීමනා", freeDelivery: "දිවයින පුරා නොමිලේ බෙදාහැරීම", overAmount: "{amount} ඉක්මවන ඇණවුම් සඳහා", viewDeliveryPolicy: "බෙදාහැරීමේ ප්‍රතිපත්තිය බලන්න", tradeCatalog: "වෙළඳ නාමාවලිය", matchingProducts: "ගැළපෙන නිෂ්පාදන {count}", availableProducts: "නිෂ්පාදන {count}ක් ලබාගත හැක", sortBy: "අනුපිළිවෙළ", featured: "විශේෂිත", priceLowHigh: "මිල: අඩු සිට වැඩි", priceHighLow: "මිල: වැඩි සිට අඩු", filters: "පෙරහන්", clearFilters: "පෙරහන් ඉවත් කරන්න", noProducts: "නිෂ්පාදන හමු නොවීය", tryAnother: "වෙනත් සෙවුමක් හෝ ප්‍රවර්ගයක් උත්සාහ කරන්න.", loadMore: "තවත් නිෂ්පාදන පූරණය කරන්න ({count} ඉතිරි)", showingAll: "ලබාගත හැකි නිෂ්පාදන {count}ම පෙන්වයි.", favorite: "ප්‍රියතම", add: "එක් කරන්න", addToCart: "කරත්තයට එක් කරන්න", perCase: "පෙට්ටියකට", cases: "පෙට්ටි", case: "පෙට්ටිය", minimumOrder: "අවම ඇණවුම: {count} {unit}", yourOrder: "ඔබේ ඇණවුම", shoppingCart: "සාප්පු කරත්තය", cartEmpty: "ඔබේ කරත්තය හිස්ය", cartEmptyDesc: "ඇණවුමක් ආරම්භ කිරීමට තොග නිෂ්පාදන එක් කරන්න.", subtotal: "උප එකතුව", paymentSeparately: "ඇණවුම යැවීමෙන් පසු ගෙවීම වෙනම සකස් කෙරේ.", submitOrder: "ඇණවුම යවන්න", orderSubmitted: "ඇණවුම #{id} සාර්ථකව යවන ලදී!", orderFailed: "ඇණවුම යැවීමට නොහැකි විය. නැවත උත්සාහ කරන්න.", productDetails: "නිෂ්පාදන විස්තර", productDescription: "නිෂ්පාදන විස්තරය", productDescriptionText: "මෙම තොග නිෂ්පාදනය තහවුරු කළ සැපයුම්කරුවන්ගෙන් ලබාගනී.", orderConfirmed: "ඇණවුම තහවුරු විය", preparingOrder: "ඇණවුම සූදානම් වේ", packingItems: "ගබඩාව ඔබේ භාණ්ඩ ඇසුරුම් කරයි", outForDelivery: "බෙදාහැරීමට පිටත්ව ඇත", expectedTomorrow: "හෙට අපේක්ෂිතයි", delivered: "බෙදාහරින ලදී", close: "වසන්න", closeTracking: "ට්‍රැකින් වසන්න", orderStatus: "ඇණවුම් තත්ත්වය", tracking: "ට්‍රැකින් #{id}", currentStatus: "වත්මන් තත්ත්වය", trackingUnavailable: "මෙම ඇණවුම සඳහා සජීවී ප්‍රවාහක තොරතුරු තවම ලබාගත නොහැක.", packageBreakdown: "ඇණවුම් පැකේජ විස්තර", totalOrder: "සම්පූර්ණ තොග ඇණවුම: පෙට්ටි {count}ක්.", account: "වෙළඳ ගිණුම", accountStatus: "ගිණුම් තත්ත්වය", systemAdministrator: "පද්ධති පරිපාලක", verifiedBuyer: "තහවුරු කළ වෙළඳ ගැනුම්කරු", role: "භූමිකාව", status: "තත්ත්වය", contact: "සම්බන්ධතාව", closeProfile: "පැතිකඩ වසන්න", logisticsTerms: "ප්‍රවාහන කොන්දේසි", deliveryPolicy: "බෙදාහැරීම් ප්‍රතිපත්තිය", islandwideLogistics: "දිවයින පුරා තොග ප්‍රවාහනය", deliveryPolicyDesc: "ශ්‍රී ලංකාවේ දිස්ත්‍රික්ක 25ටම විශ්වාසදායී තොග බෙදාහැරීමක් සිදු කරමු.", freeDeliveryRule: "නොමිලේ බෙදාහැරීම: රු. 50,000 ඉක්මවන තොග ඇණවුම් සඳහා.", metroDispatch: "නගර බෙදාහැරීම: බස්නාහිර සහ මධ්‍යම පළාත්වලට පැය 24–48.", outstationDispatch: "පිට පළාත් බෙදාහැරීම: පැය 48–72.", selfPickup: "ස්වයං ලබාගැනීම: සතියේ දිනවල මධ්‍යම ගබඩාවෙන් ලබාගත හැක.", gotIt: "හරි", qualityGuarantee: "ගුණාත්මක සහතිකය", supplierAssurance: "තහවුරු කළ සැපයුම්කරු සහතිකය", supplierAssuranceDesc: "ALPHA TRADE CENTRE හි ලැයිස්තුගත සෑම වෙළඳ නාමයක්ම තහවුරු කර ඇත.", warehouseInspection: "ගබඩා ගුණාත්මක පරීක්ෂාව", warehouseInspectionDesc: "සෑම කණ්ඩායමක්ම යැවීමට පෙර පරීක්ෂා කරයි.", damagedReplacement: "හානි වූ භාණ්ඩ ප්‍රතිස්ථාපනය", damagedReplacementDesc: "හානි වූ භාණ්ඩ සඳහා දින හතක ප්‍රතිස්ථාපනයක් හෝ ණය සටහනක්.", batchTraceability: "කණ්ඩායම් සොයාගැනීම", batchTraceabilityDesc: "ගුණාත්මක සහ අනුකූලතා වාර්තා පවත්වාගෙන යයි.", notifications: "දැනුම්දීම්", adminAlerts: "පරිපාලන ඇඟවීම්", newApprovalRequests: "නව අනුමැති ඉල්ලීම්", yourUpdates: "ඔබේ යාවත්කාලීන", noApprovalRequests: "නව අනුමැති ඉල්ලීම් නැත.", reviewApprovals: "අනුමැති බලන්න", noOrderUpdates: "ඇණවුම් යාවත්කාලීන නැත.", adminConsole: "පරිපාලන කොන්සෝලය", allSystemsOperational: "සියලු පද්ධති ක්‍රියාත්මකයි", catalog: "නාමාවලිය", dashboard: "ඩෑෂ්බෝඩ්", logout: "ඉවත් වන්න", searchProducts: "නිෂ්පාදන සොයන්න…", item: "අයිතමය", items: "අයිතම", buyerPortal: "ගැනුම්කරු පෝර්ටලය", overview: "දළ විශ්ලේෂණය", myOrders: "මගේ ඇණවුම්", savedProducts: "සුරැකි නිෂ්පාදන", reorderLists: "නැවත ඇණවුම් ලැයිස්තු", activeTradeAccount: "වෙළඳ ගිණුම සක්‍රීයයි", buyerDashboard: "ගැනුම්කරු ඩෑෂ්බෝඩ්", goodMorning: "සුභ උදෑසනක්, {name}", buyerDashboardDesc: "ඔබේ වෙළඳ ගිණුමේ සිදුවන දේ මෙන්න.", createNewOrder: "නව ඇණවුමක් සාදන්න", recordedSpend: "වාර්තාගත වියදම", submittedOrders: "යවන ලද ඇණවුම්", ordersOnRecord: "වාර්තාගත ඇණවුම්", inTransit: "ගමන් කරමින්", estimatedArrival: "පැය 48ක් ඇතුළත පැමිණීම", buyerAccountStatus: "ගිණුම් තත්ත්වය", contactFinance: "ගෙවීම් කොන්දේසි සඳහා මූල්‍ය අංශය අමතන්න", purchasing: "මිලදී ගැනීම්", monthlySpend: "මාසික වියදම", totalSpend: "මුළු වියදම", lastSixMonths: "පසුගිය මාස හය", liveOrder: "සජීවී ඇණවුම", deliveryProgress: "බෙදාහැරීමේ ප්‍රගතිය", noDeliveries: "තවම බෙදාහැරීම් නැත", ordersWillAppear: "ඔබ යවන ඇණවුම් මෙහි පෙන්වනු ඇත.", orderHistory: "ඇණවුම් ඉතිහාසය", recentOrders: "මෑත ඇණවුම්", viewAllOrders: "සියලු ඇණවුම් බලන්න", order: "ඇණවුම", date: "දිනය", amount: "මුදල", noOrders: "තවම ඇණවුම් යවා නැත.", noSavedProducts: "සුරැකි නිෂ්පාදන නැත", saveProductsDesc: "මෙම විශේෂාංගය ඔබේ ගිණුමට ලබාදුන් විට නාමාවලියෙන් නිෂ්පාදන සුරකින්න.", noReorderLists: "නැවත ඇණවුම් ලැයිස්තු නැත", reorderListsDesc: "ලැයිස්තු සුරැකූ පසු මෙහි පෙන්වනු ඇත.", adminDashboard: "පරිපාලන ඩෑෂ්බෝඩ්", platformOverview: "වේදිකා දළ විශ්ලේෂණය", platformOverviewDesc: "ගැනුම්කරු ක්‍රියාකාරකම්, නාමාවලි තත්ත්වය සහ ඇණවුම් ප්‍රවාහය නිරීක්ෂණය කරන්න.", lastUpdated: "අවසන් යාවත්කාලීනය", activeBuyers: "සක්‍රීය ගැනුම්කරුවන්", currentActiveAccounts: "වත්මන් සක්‍රීය ගිණුම්", pendingApprovals: "පොරොත්තු අනුමැති", awaitingReview: "සමාලෝචනය බලාපොරොත්තුවෙන්", totalOrders: "මුළු ඇණවුම්", grossValue: "{amount} මුළු වටිනාකම", inStockCount: "{count} තොගයේ", retention: "රඳවාගැනීම", buyerRetention: "ගැනුම්කරු රඳවාගැනීම", retentionDescription: "දී ඇති කාලය තුළ අවම වශයෙන් එක් ඇණවුමක් කළ ගැනුම්කරුවන්ගේ ප්‍රතිශතය.", healthy: "යහපත්", approvals: "අනුමැති", pendingApprovalCount: "අනුමැති {count}ක් පොරොත්තුවේ", updatedNow: "දැන් යාවත්කාලීන කළා", userRetention: "පරිශීලක රඳවාගැනීම", buyerActivityMatrix: "ගැනුම්කරු ක්‍රියාකාරකම් මැට්‍රික්ස්", buyerManagement: "ගැනුම්කරු කළමනාකරණය", totalBuyers: "මුළු ගැනුම්කරුවන්", active: "සක්‍රීය", searchBuyers: "ගැනුම්කරුවන් සොයන්න…", loadingBuyers: "ගැනුම්කරුවන් පූරණය වෙමින්…", noBuyers: "ගැනුම්කරුවන් හමු නොවීය.", approve: "අනුමත කරන්න", catalogManagement: "නාමාවලි කළමනාකරණය", newProduct: "නව නිෂ්පාදනය", addToCatalog: "නාමාවලියට එක් කරන්න", sku: "SKU", productName: "නිෂ්පාදන නාමය", category: "ප්‍රවර්ගය", packSize: "පැකේජ ප්‍රමාණය", price: "මිල (රු.)", stock: "තොගය", outOfStock: "තොගයේ නැත", cancel: "අවලංගු", saving: "සුරකිමින්…", saveProduct: "නිෂ්පාදනය එක් කරන්න", noCatalogProducts: "නාමාවලි නිෂ්පාදන නැත.", unableLoad: "පෝර්ටල් දත්ත පූරණය කළ නොහැක. සම්බන්ධතාව පරීක්ෂා කර නැවත උත්සාහ කරන්න.", unableLoadBuyers: "ගැනුම්කරුවන් පූරණය කළ නොහැක. නැවත උත්සාහ කරන්න.", unableUpdateBuyer: "ගැනුම්කරු යාවත්කාලීන කළ නොහැක. නැවත උත්සාහ කරන්න.", unableSaveProduct: "නිෂ්පාදනය සුරැකිය නොහැක. ක්ෂේත්‍ර පරීක්ෂා කර නැවත උත්සාහ කරන්න.", quantity: "ප්‍රමාණය", orderManagement: "ඇණවුම් කළමනාකරණය", loadingOrders: "ඇණවුම් පූරණය වෙමින්…", allStatuses: "සියලු තත්ත්ව", loadMoreOrders: "තවත් ඇණවුම් පූරණය කරන්න", orderDetail: "ඇණවුම් විස්තරය", deliveryAddress: "බෙදාහැරීමේ ලිපිනය", poReference: "PO යොමුව", paymentTerms: "ගෙවීම් කොන්දේසි", reject: "ප්‍රතික්ෂේප කරන්න", rejectReason: "හේතුව", fulfilled: "සපුරාලන ලද", saveFulfillment: "සපුරාලීම සුරකින්න", updateStatus: "තත්ත්වය යාවත්කාලීන කරන්න", shipment: "ප්‍රවාහනය", carrier: "ප්‍රවාහකයා", trackingRef: "ට්‍රැකින් යොමුව", recordShipment: "ප්‍රවාහනය සටහන් කරන්න", statusHistory: "තත්ත්ව ඉතිහාසය", businessProfile: "ව්‍යාපාරික පැතිකඩ", businessName: "ව්‍යාපාර නාමය", contactName: "සම්බන්ධතා නාමය", phone: "දුරකථනය", district: "දිස්ත්‍රික්කය", businessType: "ව්‍යාපාර වර්ගය", saveProfile: "පැතිකඩ සුරකින්න", profileSaved: "පැතිකඩ සුරකින ලදී.",
  },
} as const;

export type TranslationKey = keyof typeof translations.en;
type TranslationValues = Record<string, string | number>;

const supplementalTranslations: Record<Language, Partial<Record<TranslationKey, string>>> = {
  en: {},
  ta: {
    alreadyRegistered: "ஏற்கனவே பதிவு செய்துள்ளீர்களா?", switchingToSignIn: "உள்நுழைவுக்குத் திரும்புகிறது…", switchToSignInFailed: "உள்நுழைவுக்குத் திரும்ப முடியவில்லை. மீண்டும் முயற்சிக்கவும்.",
    superAdminPortal: "சூப்பர் நிர்வாகி போர்டல்", superAdminAccess: "சூப்பர் நிர்வாகி அணுகல்", superAdminVerification: "சூப்பர் நிர்வாகி சரிபார்ப்பு", superAdminVerificationDesc: "உங்கள் சரிபார்க்கப்பட்ட மின்னஞ்சலுக்கு அனுப்பிய ஆறு இலக்க குறியீட்டை உள்ளிடவும்.", sendVerificationCode: "சரிபார்ப்பு குறியீட்டை அனுப்பவும்", verifyAndContinue: "சரிபார்த்து தொடரவும்", secureVerification: "பாதுகாப்பான சரிபார்ப்பு", verifyYourIdentity: "உங்கள் அடையாளத்தை சரிபார்க்கவும்", checkYourEmail: "உங்கள் மின்னஞ்சலை பார்க்கவும்", otpSentDesc: "உங்கள் சரிபார்க்கப்பட்ட மின்னஞ்சலுக்கு அனுப்பப்பட்ட 6 இலக்க பாதுகாப்புக் குறியீட்டை உள்ளிடவும்.", codeDeliveryAddress: "பாதுகாப்புக் குறியீடு அனுப்பப்படும் முகவரி", codeSent: "குறியீடு அனுப்பப்பட்டது", sendingCode: "குறியீடு அனுப்பப்படுகிறது…", verificationCode: "சரிபார்ப்புக் குறியீடு", verifyingCode: "குறியீடு சரிபார்க்கப்படுகிறது…", didNotReceiveCode: "மின்னஞ்சல் கிடைக்கவில்லையா?", resendCode: "குறியீட்டை மீண்டும் அனுப்பவும்", resendIn: "{seconds} வினாடிகளில் மீண்டும் அனுப்பவும்", otpExpiryNotice: "குறியீடு 5 நிமிடங்களில் காலாவதியாகும்; ஒருமுறை மட்டுமே பயன்படுத்தலாம்.", secureSessionNotice: "மறைகுறியாக்கப்பட்ட அமர்வு சார்ந்த சரிபார்ப்பு", otpSendFailed: "குறியீட்டை அனுப்ப முடியவில்லை. இணைப்பைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.", otpInvalid: "குறியீடு தவறானது அல்லது காலாவதியானது. புதிய குறியீட்டை கோரவும்.", allUsers: "அனைத்து பயனர்கள்", auditLogs: "தணிக்கை பதிவுகள்", systemSettings: "கணினி அமைப்புகள்", systemHealth: "கணினி நிலை", emergencyActions: "அவசர நடவடிக்கைகள்", disableAccount: "கணக்கை முடக்கு", resetMfa: "MFA ஐ மீட்டமை", resetPassword: "கடவுச்சொல் மீட்டமைப்பை அனுப்பு", revokeSessions: "அமர்வுகளை ரத்து செய்", promoteSuperAdmin: "சூப்பர் நிர்வாகியாக உயர்த்து", demoteAdmin: "நிர்வாகியாக தாழ்த்து", bulkUpdate: "மொத்த புதுப்பிப்பு", maintenanceMode: "வாங்குபவர் பராமரிப்பு நிலை", saveSettings: "அமைப்புகளைச் சேமி", healthDegraded: "கணினி நிலை பாதிக்கப்பட்டுள்ளது", orderOverride: "ஆர்டர் முடிவை மாற்று", superAdminReason: "இந்த சிறப்பு நடவடிக்கைக்கான காரணம்", refresh: "புதுப்பி", tooManyProductImages: "ஒரு தயாரிப்புக்கு 12 படங்கள் வரை பதிவேற்றலாம்.", unableSaveCategory: "வகையைச் சேமிக்க முடியவில்லை.", manageCategories: "வகைகளை நிர்வகிக்கவும்", selectCategory: "ஒரு வகையைத் தேர்ந்தெடுக்கவும்", productImages: "தயாரிப்பு படங்கள்", productImagesHint: "12 படங்கள் வரை பதிவேற்றவும். முதல் படம் பட்டியல் அட்டையாகும்.", uploadImages: "படங்களைப் பதிவேற்றவும்", productImageNumber: "தயாரிப்பு படம் {number}", primaryImage: "முதன்மை", newCategory: "புதிய வகை", categoryNamePlaceholder: "வகையின் பெயர்", addCategory: "வகையைச் சேர்க்கவும்", disabled: "முடக்கப்பட்டது", disable: "முடக்கு", previousImage: "முந்தைய தயாரிப்பு படம்", nextImage: "அடுத்த தயாரிப்பு படம்", editProduct: "தயாரிப்பைத் திருத்து", edit: "திருத்து", saveChanges: "மாற்றங்களைச் சேமி", imageEnhancement: "AI பட மேம்பாடு", imageEnhancementDesc: "அசல் படத்தைப் பாதுகாத்து சதுர தயாரிப்பு படத்தை உருவாக்கவும்.", enhanceImages: "படங்களை மேம்படுத்து", retryEnhancements: "தோல்வியடைந்த படங்களை மீண்டும் முயற்சி", queueingEnhancement: "வரிசைப்படுத்துகிறது…", loadingImageEnhancements: "பட நிலையை ஏற்றுகிறது…", unableLoadImageEnhancements: "பட நிலையை ஏற்ற முடியவில்லை.", unableQueueImageEnhancements: "பட மேம்பாட்டை வரிசைப்படுத்த முடியவில்லை.", enhancementNotStarted: "தொடங்கவில்லை", enhancementQueued: "வரிசையில்", enhancementProcessing: "செயலாக்குகிறது", enhancementReady: "தயார்", enhancementFailed: "தோல்வி", enhancementPaused: "இடைநிறுத்தப்பட்டது",
    systemAdmin: "கணினி நிர்வாகி", administrator: "நிர்வாகி", buyer: "வாங்குபவர்", business: "வணிகம்",
    orders: "ஆர்டர்கள்", actions: "செயல்கள்", lastActive: "கடைசியாக செயல்பட்டது", pending: "நிலுவையில்",
    skipToContent: "உள்ளடக்கத்திற்குச் செல்லவும்", openMenu: "மெனுவைத் திறக்கவும்", clearSearch: "தேடலை அழிக்கவும்",
    needHelp: "உதவி தேவையா?", searchOrders: "ஆர்டர்களைத் தேடுங்கள்…",
    productImage: "தயாரிப்பு படம்", loadingProductImages: "இணைக்கப்பட்ட படங்களை ஏற்றுகிறது…", attachedImageCount: "இணைக்கப்பட்ட படங்கள்: {count}", removeProductImage: "தயாரிப்பு படம் {number} அகற்று", unableLoadProductImages: "அனைத்து தயாரிப்பு படங்களையும் ஏற்ற முடியவில்லை. கிடைக்கும் படங்கள் காட்டப்படுகின்றன.", uploadImage: "படத்தைப் பதிவேற்றவும்", uploading: "பதிவேற்றுகிறது…",
    imageTooLarge: "படம் மிகவும் பெரியது (அதிகபட்சம் 5MB)", invalidImageType: "JPEG, PNG, WebP மட்டுமே அனுமதிக்கப்படும்", remove: "அகற்று", viewDetails: "விவரங்களைக் காண்க", viewImage: "படத்தைக் காண்க", viewFullScreen: "முழுத்திரையில் காண்க", closeFullScreen: "முழுத்திரையை மூடுக", imageCount: "படம் {current} / {total}", signOutOtherSessions: "மற்ற அமர்வுகளிலிருந்து வெளியேறு", sessionsRevoked: "மற்ற அமர்வுகள் நிறுத்தப்பட்டன.", sessionsRevokeFailed: "மற்ற அமர்வுகளை நிறுத்த முடியவில்லை. மீண்டும் முயற்சிக்கவும்.",
    buyerManagementDesc: "வாங்குபவர் விண்ணப்பங்கள், கணக்கு நிலை மற்றும் அணுகல் நிலையை மதிப்பாய்வு செய்யவும்.", suspended: "இடைநிறுத்தப்பட்டது", rejected: "நிராகரிக்கப்பட்டது", filterByStatus: "நிலைப்படி வடிகட்டு", suspend: "இடைநிறுத்து", reactivate: "மீண்டும் செயல்படுத்து", confirm: "உறுதிப்படுத்து", confirmAction: "செயலை உறுதிப்படுத்து", confirmStatusChange: "நிலை மாற்றத்தை உறுதிப்படுத்து", statusChangeWarning: "இது வாங்குபவரின் போர்டல் அணுகலை மாற்றும். தணிக்கைக்காக காரணத்தைச் சேர்க்கவும்.", reasonPlaceholder: "இந்த நிலை மாற்றத்தை விளக்கவும்…", orderActionWarning: "இது ஆர்டர் செயல்முறையை மாற்றும் மற்றும் நிறைவேற்றலை பாதிக்கலாம். ஆர்டரை மதிப்பாய்வு செய்த பின் தொடரவும்.", catalogManagementDesc: "வாங்குபவர்களுக்கான தயாரிப்புகள், விலை மற்றும் கையிருப்பு தகவல்களைத் துல்லியமாக வைத்திருங்கள்.", searchCatalog: "பட்டியலைத் தேடுங்கள்…", filterByCategory: "வகைப்படி வடிகட்டு", allCategories: "அனைத்து வகைகள்", inStockOnly: "கையிருப்பில் உள்ளவை மட்டும்", orderManagementDesc: "ஆர்டர் செயல்பாட்டை மதிப்பாய்வு செய்து ஒவ்வொரு ஆர்டரையும் நிறைவேற்றல் நிலைக்கு நகர்த்தவும்.",
    createBuyerAccount: "வாங்குபவர் கணக்கை உருவாக்கு", createAccount: "கணக்கை உருவாக்கு", resetYourPassword: "கடவுச்சொல்லை மீட்டமைக்கவும்", creatingAccount: "கணக்கு உருவாக்கப்படுகிறது…", sendingLink: "இணைப்பு அனுப்பப்படுகிறது…", sendResetLink: "மீட்டமைப்பு இணைப்பை அனுப்பு", signInDesc: "உங்கள் வர்த்தக கணக்கை அணுக உங்கள் வணிக மின்னஞ்சல் மற்றும் கடவுச்சொல்லுடன் உள்நுழையவும்.", verifyEmailDesc: "உங்கள் வாங்குபவர் சுயவிவரத்தை சமர்ப்பிப்பதற்கு முன் உங்கள் மின்னஞ்சலைச் சரிபார்க்கவும்.", resetEmailDesc: "கணக்கு இருந்தால் பாதுகாப்பான, ஒரு முறை மட்டுமே பயன்படுத்தும் இணைப்பை அனுப்புவோம்.", backToSignIn: "உள்நுழைவுக்குத் திரும்பு", checkEmailVerifyNotice: "உங்கள் கணக்கைச் சரிபார்க்க உங்கள் மின்னஞ்சலைச் சரிபார்க்கவும், பின்னர் உள்நுழைய இங்கு திரும்புங்கள்.", passwordResetSentNotice: "அந்த மின்னஞ்சல் பதிவுசெய்யப்பட்டிருந்தால், கடவுச்சொல் மீட்டமைப்பு இணைப்பு விரைவில் வந்துசேரும்.", buyerRegistration: "வாங்குபவர் பதிவு", completeTradeProfile: "உங்கள் வர்த்தக சுயவிவரத்தைப் பூர்த்தி செய்யவும்", profileSetupDesc: "உங்கள் மின்னஞ்சல் சரிபார்க்கப்பட்டது. நிர்வாகி அங்கீகாரத்திற்காக உங்கள் வணிக விவரங்களைச் சமர்ப்பிக்கவும்.", submitting: "சமர்ப்பிக்கிறது…", submitForApproval: "ஒப்புதலுக்குச் சமர்ப்பிக்கவும்", approvalPendingTitle: "ஒப்புதல் நிலுவையில் உள்ளது", accessUnavailableTitle: "போர்டல் அணுகல் கிடைக்கவில்லை", approvalPendingDesc: "உங்கள் மின்னஞ்சல் மற்றும் வாங்குபவர் சுயவிவரம் முடிவடைந்தது. Alpha Trade Centre நிர்வாகி விண்ணப்பத்தை மதிப்பாய்வு செய்து அணுகல் அங்கீகரிக்கப்படும் போது உங்களுக்கு மின்னஞ்சல் அனுப்புவார்.", accessUnavailableDesc: "உங்கள் போர்டல் கணக்கு தற்போது கிடைக்கவில்லை. இது தவறென நீங்கள் நம்பினால் நிர்வாகியைத் தொடர்புகொள்ளவும்.", passwordRecovery: "கடவுச்சொல் மீட்பு", chooseNewPassword: "புதிய கடவுச்சொல்லைத் தேர்ந்தெடுக்கவும்", chooseNewPasswordDesc: "குறைந்தது 12 எழுத்துகளைப் பயன்படுத்தவும், பழைய கடவுச்சொல்லை மீண்டும் பயன்படுத்த வேண்டாம்.", newPassword: "புதிய கடவுச்சொல்", confirmPassword: "கடவுச்சொல்லை உறுதிப்படுத்தவும்", updatePassword: "கடவுச்சொல்லைப் புதுப்பிக்கவும்", resetLinkMissingToken: "இந்த மீட்டமைப்பு இணைப்பில் டோக்கன் இல்லை.", passwordsDoNotMatch: "கடவுச்சொற்கள் பொருந்தவில்லை.", resetLinkInvalid: "இந்த மீட்டமைப்பு இணைப்பு செல்லுபடியாகாது அல்லது காலாவதியானது.", passwordChangedSuccess: "உங்கள் கடவுச்சொல் மாற்றப்பட்டது. இப்போது நீங்கள் உள்நுழைய திரும்புங்கள்.",
  },
  si: {
    alreadyRegistered: "දැනටමත් ලියාපදිංචි වී තිබේද?", switchingToSignIn: "පිවිසුමට ආපසු යමින්…", switchToSignInFailed: "පිවිසුමට ආපසු යා නොහැක. නැවත උත්සාහ කරන්න.",
    superAdminPortal: "සුපිරි පරිපාලක පෝර්ටලය", superAdminAccess: "සුපිරි පරිපාලක ප්‍රවේශය", superAdminVerification: "සුපිරි පරිපාලක සත්‍යාපනය", superAdminVerificationDesc: "ඔබගේ තහවුරු කළ විද්‍යුත් තැපෑලට යවන ලද අංක හයක කේතය ඇතුළත් කරන්න.", sendVerificationCode: "සත්‍යාපන කේතය යවන්න", verifyAndContinue: "සත්‍යාපනය කර ඉදිරියට යන්න", secureVerification: "ආරක්ෂිත සත්‍යාපනය", verifyYourIdentity: "ඔබගේ අනන්‍යතාව තහවුරු කරන්න", checkYourEmail: "ඔබගේ විද්‍යුත් තැපෑල බලන්න", otpSentDesc: "ඔබගේ තහවුරු කළ විද්‍යුත් තැපෑලට යැවූ ඉලක්කම් 6 ආරක්ෂක කේතය ඇතුළත් කරන්න.", codeDeliveryAddress: "ආරක්ෂක කේතය යවන ලිපිනය", codeSent: "කේතය යවන ලදී", sendingCode: "කේතය යවමින්…", verificationCode: "සත්‍යාපන කේතය", verifyingCode: "කේතය තහවුරු කරමින්…", didNotReceiveCode: "විද්‍යුත් තැපෑල නොලැබුණාද?", resendCode: "කේතය නැවත යවන්න", resendIn: "තත්පර {seconds}කින් නැවත යවන්න", otpExpiryNotice: "කේතය මිනිත්තු 5කින් කල් ඉකුත් වන අතර එක් වරක් පමණක් භාවිත කළ හැක.", secureSessionNotice: "සංකේතනය කළ සැසි-බැඳි සත්‍යාපනය", otpSendFailed: "කේතය යැවීමට නොහැකි විය. සම්බන්ධතාව පරීක්ෂා කර නැවත උත්සාහ කරන්න.", otpInvalid: "කේතය වැරදි හෝ කල් ඉකුත් වී ඇත. නව කේතයක් ඉල්ලන්න.", allUsers: "සියලු පරිශීලකයන්", auditLogs: "විගණන සටහන්", systemSettings: "පද්ධති සැකසුම්", systemHealth: "පද්ධති සෞඛ්‍යය", emergencyActions: "හදිසි ක්‍රියා", disableAccount: "ගිණුම අක්‍රිය කරන්න", resetMfa: "MFA නැවත සකසන්න", resetPassword: "මුරපද නැවත සැකසුම යවන්න", revokeSessions: "සැසි අවලංගු කරන්න", promoteSuperAdmin: "සුපිරි පරිපාලක ලෙස උසස් කරන්න", demoteAdmin: "පරිපාලක ලෙස පහත් කරන්න", bulkUpdate: "තොග යාවත්කාලීනය", maintenanceMode: "ගැනුම්කරු නඩත්තු මාදිලිය", saveSettings: "සැකසුම් සුරකින්න", healthDegraded: "පද්ධති සෞඛ්‍යය පිරිහී ඇත", orderOverride: "ඇණවුම් තීරණය වෙනස් කරන්න", superAdminReason: "මෙම විශේෂ ක්‍රියාව සඳහා හේතුව", refresh: "යාවත්කාලීන කරන්න", tooManyProductImages: "එක් නිෂ්පාදනයකට පින්තූර 12ක් දක්වා උඩුගත කළ හැක.", unableSaveCategory: "ප්‍රවර්ගය සුරැකිය නොහැක.", manageCategories: "ප්‍රවර්ග කළමනාකරණය", selectCategory: "ප්‍රවර්ගයක් තෝරන්න", productImages: "නිෂ්පාදන පින්තූර", productImagesHint: "පින්තූර 12ක් දක්වා උඩුගත කරන්න. පළමු පින්තූරය නාමාවලි කවරය වේ.", uploadImages: "පින්තූර උඩුගත කරන්න", productImageNumber: "නිෂ්පාදන පින්තූරය {number}", primaryImage: "ප්‍රධාන", newCategory: "නව ප්‍රවර්ගය", categoryNamePlaceholder: "ප්‍රවර්ග නාමය", addCategory: "ප්‍රවර්ගය එක් කරන්න", disabled: "අක්‍රියයි", disable: "අක්‍රිය කරන්න", previousImage: "පෙර නිෂ්පාදන පින්තූරය", nextImage: "ඊළඟ නිෂ්පාදන පින්තූරය", editProduct: "නිෂ්පාදනය සංස්කරණය", edit: "සංස්කරණය", saveChanges: "වෙනස්කම් සුරකින්න", imageEnhancement: "AI පින්තූර වැඩිදියුණු කිරීම", imageEnhancementDesc: "මුල් පින්තූරය ආරක්ෂා කරමින් චතුරස්‍ර නිෂ්පාදන පින්තූරයක් සාදන්න.", enhanceImages: "පින්තූර වැඩිදියුණු කරන්න", retryEnhancements: "අසාර්ථක පින්තූර නැවත උත්සාහ කරන්න", queueingEnhancement: "පෝලිම්ගත කරමින්…", loadingImageEnhancements: "පින්තූර තත්ත්වය පූරණය කරමින්…", unableLoadImageEnhancements: "පින්තූර තත්ත්වය පූරණය කළ නොහැක.", unableQueueImageEnhancements: "පින්තූර වැඩිදියුණු කිරීම පෝලිම්ගත කළ නොහැක.", enhancementNotStarted: "ආරම්භ කර නැත", enhancementQueued: "පෝලිමේ", enhancementProcessing: "සකසමින්", enhancementReady: "සූදානම්", enhancementFailed: "අසාර්ථකයි", enhancementPaused: "නවතා ඇත",
    systemAdmin: "පද්ධති පරිපාලක", administrator: "පරිපාලක", buyer: "ගැනුම්කරු", business: "ව්‍යාපාරය",
    orders: "ඇණවුම්", actions: "ක්‍රියා", lastActive: "අවසන් ක්‍රියාකාරකම", pending: "පොරොත්තුවේ",
    skipToContent: "අන්තර්ගතයට යන්න", openMenu: "මෙනුව විවෘත කරන්න", clearSearch: "සෙවීම මකන්න",
    needHelp: "උදව් අවශ්‍යද?", searchOrders: "ඇණවුම් සොයන්න…",
    productImage: "නිෂ්පාදන පින්තූරය", loadingProductImages: "අමුණා ඇති පින්තූර පූරණය කරමින්…", attachedImageCount: "අමුණා ඇති පින්තූර: {count}", removeProductImage: "නිෂ්පාදන පින්තූරය {number} ඉවත් කරන්න", unableLoadProductImages: "සියලු නිෂ්පාදන පින්තූර පූරණය කළ නොහැක. ලබාගත හැකි පින්තූර පෙන්වයි.", uploadImage: "පින්තූරය උඩුගත කරන්න", uploading: "උඩුගත කරමින්…",
    imageTooLarge: "පින්තූරය ඉතා විශාලයි (උපරම 5MB)", invalidImageType: "JPEG, PNG, WebP පමණක් අනුමතයි", remove: "ඉවත් කරන්න", viewDetails: "විස්තර බලන්න", viewImage: "පින්තූරය බලන්න", viewFullScreen: "සම්පූර්ණ තිරයෙන් බලන්න", closeFullScreen: "සම්පූර්ණ තිරය වසන්න", imageCount: "පින්තූරය {current} / {total}", signOutOtherSessions: "අනෙකුත් සැසිවලින් ඉවත් වන්න", sessionsRevoked: "අනෙකුත් සැසි අවලංගු කරන ලදී.", sessionsRevokeFailed: "අනෙකුත් සැසි අවලංගු කළ නොහැක. නැවත උත්සාහ කරන්න.",
    buyerManagementDesc: "ගැනුම්කරු අයදුම්පත්, ගිණුම් තත්ත්වය සහ ප්‍රවේශ තත්ත්වය සමාලෝචනය කරන්න.", suspended: "අත්හිටුවා ඇත", rejected: "ප්‍රතික්ෂේපිතයි", filterByStatus: "තත්ත්වය අනුව පෙරන්න", suspend: "අත්හිටුවන්න", reactivate: "නැවත සක්‍රීය කරන්න", confirm: "තහවුරු කරන්න", confirmAction: "ක්‍රියාව තහවුරු කරන්න", confirmStatusChange: "තත්ත්ව වෙනස තහවුරු කරන්න", statusChangeWarning: "මෙය ගැනුම්කරුගේ පෝර්ටල් ප්‍රවේශය වෙනස් කරයි. විගණනය සඳහා හේතුවක් එක් කරන්න.", reasonPlaceholder: "මෙම තත්ත්ව වෙනස පැහැදිලි කරන්න…", orderActionWarning: "මෙය ඇණවුම් ක්‍රියාවලිය වෙනස් කර පිරවුමට බලපානු ඇත. සමාලෝචනයෙන් පසු පමණක් ඉදිරියට යන්න.", catalogManagementDesc: "ගැනුම්කරුවන් සඳහා නිෂ්පාදන, මිල සහ තොග තොරතුරු නිවැරදිව තබාගන්න.", searchCatalog: "නාමාවලිය සොයන්න…", filterByCategory: "ප්‍රවර්ගය අනුව පෙරන්න", allCategories: "සියලු ප්‍රවර්ග", inStockOnly: "තොගයේ ඇති ඒවා පමණයි", orderManagementDesc: "ඇණවුම් ක්‍රියාකාරකම් සමාලෝචනය කර සෑම ඇණවුමක්ම පිරවුම් ක්‍රියාවලිය හරහා ගෙන යන්න.",
    createBuyerAccount: "ගැනුම්කරු ගිණුමක් සාදන්න", createAccount: "ගිණුම සාදන්න", resetYourPassword: "මුරපදය නැවත සකසන්න", creatingAccount: "ගිණුම සෑදෙමින්…", sendingLink: "සබැඳිය යවමින්…", sendResetLink: "නැවත සැකසුම් සබැඳිය යවන්න", signInDesc: "ඔබේ වෙළඳ ගිණුමට ප්‍රවේශ වීමට ඔබේ ව්‍යාපාරික විද්‍යුත් තැපෑල සහ මුරපදය භාවිතයෙන් පිවිසෙන්න.", verifyEmailDesc: "ඔබේ ගැනුම්කරු පැතිකඩ ඉදිරිපත් කිරීමට පෙර ඔබේ විද්‍යුත් තැපෑල සත්‍යාපනය කරන්න.", resetEmailDesc: "ගිණුම පවතී නම් අපි ආරක්ෂිත, එක් වරක් පමණක් භාවිත කළ හැකි සබැඳියක් යවන්නෙමු.", backToSignIn: "නැවත පිවිසීමට යන්න", checkEmailVerifyNotice: "ඔබගේ ගිණුම සත්‍යාපනය කිරීමට විද්‍යුත් තැපෑල පරීක්ෂා කර, පිවිසීමට මෙහි පැමිණෙන්න.", passwordResetSentNotice: "එම විද්‍යුත් තැපෑල ලියාපදිංචි කර ඇත්නම්, මුරපද නැවත සැකසුම් සබැඳියක් ළඟදීම ලැබෙනු ඇත.", buyerRegistration: "ගැනුම්කරු ලියාපදිංචිය", completeTradeProfile: "ඔබේ වෙළඳ පැතිකඩ සම්පූර්ණ කරන්න", profileSetupDesc: "ඔබගේ විද්‍යුත් තැපෑල තහවුරු කර ඇත. පරිපාලක අනුමැතිය සඳහා ඔබේ ව්‍යාපාරික තොරතුරු ඉදිරිපත් කරන්න.", submitting: "ඉදිරිපත් කරමින්…", submitForApproval: "අනුමැතිය සඳහා ඉදිරිපත් කරන්න", approvalPendingTitle: "අනුමැතිය පොරොත්තුවේ පවතී", accessUnavailableTitle: "පෝර්ටල් ප්‍රවේශය ලබාගත නොහැක", approvalPendingDesc: "ඔබගේ විද්‍යුත් තැපෑල සහ ගැනුම්කරු පැතිකඩ සම්පූර්ණයි. Alpha Trade Centre පරිපාලකයෙකු අයදුම්පත සමාලෝචනය කර ප්‍රවේශය අනුමත වූ විට විද්‍යුත් තැපෑලක් යවනු ඇත.", accessUnavailableDesc: "ඔබගේ පෝර්ටල් ගිණුම දැනට ලබාගත නොහැක. මෙය වැරදි යැයි ඔබ විශ්වාස කරන්නේ නම් පරිපාලකයෙකු අමතන්න.", passwordRecovery: "මුරපද නැවත ලබාගැනීම", chooseNewPassword: "නව මුරපදයක් තෝරන්න", chooseNewPasswordDesc: "අවම වශයෙන් අක්ෂර 12ක් භාවිත කරන්න, පැරණි මුරපදයක් නැවත භාවිත නොකරන්න.", newPassword: "නව මුරපදය", confirmPassword: "මුරපදය තහවුරු කරන්න", updatePassword: "මුරපදය යාවත්කාලීන කරන්න", resetLinkMissingToken: "මෙම නැවත සැකසුම් සබැඳියේ ටෝකනය අඩංගු නොවේ.", passwordsDoNotMatch: "මුරපද ගැළපෙන්නේ නැත.", resetLinkInvalid: "මෙම නැවත සැකසුම් සබැඳිය අවලංගුයි හෝ කල් ඉකුත් වී ඇත.", passwordChangedSuccess: "ඔබගේ මුරපදය වෙනස් කරන ලදී. දැන් ඔබට නැවත පිවිසිය හැක.",
  },
};

type LanguageContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: TranslationKey, values?: TranslationValues) => string;
  formatCurrency: (value: number) => string;
  formatNumber: (value: number) => string;
  formatDate: (value: string | Date) => string;
  languageLabels: Record<Language, string>;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

function detectLanguage(): Language {
  const saved = localStorage.getItem("alpha-language") as Language | null;
  if (saved && saved in languageLabels) return saved;
  const candidates = navigator.languages?.length ? navigator.languages : [navigator.language];
  if (candidates.some(locale => locale.toLowerCase().startsWith("ta"))) return "ta";
  if (candidates.some(locale => locale.toLowerCase().startsWith("si"))) return "si";
  return "en";
}

function isLanguage(value: string | null | undefined): value is Language {
  return value === "en" || value === "ta" || value === "si";
}

function normalizeBrandName(text: string) {
  return text.replace(/ALPHA TRADE CENTER|Alpha Trade Center/g, "ALPHA TRADE CENTRE");
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const auth = useOptionalAuth();
  const user = auth?.user;
  const [language, setLanguageState] = useState<Language>(() => detectLanguage());

  useEffect(() => {
    // A profile returned by the API is authoritative. The id check avoids
    // replacing a signed-out or profile-required user's local choice with the
    // fallback identity used while onboarding.
    if (user?.id && isLanguage(user.language_preference)) {
      setLanguageState(user.language_preference);
      localStorage.setItem("alpha-language", user.language_preference);
    }
  }, [user?.id, user?.language_preference]);

  useEffect(() => {
    document.documentElement.lang = language === "en" ? "en-LK" : `${language}-LK`;
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    localStorage.setItem("alpha-language", next);
    document.documentElement.lang = next === "en" ? "en-LK" : `${next}-LK`;
    if (user?.id && user.status === "active" && user.language_preference !== next) {
      void updateProfile({ language_preference: next }).catch(() => undefined);
    }
  }, [user?.id, user?.status, user?.language_preference]);

  const value = useMemo<LanguageContextValue>(() => ({
    language,
    setLanguage,
    t: (key, values) => {
      const localized = translations[language] as Partial<Record<TranslationKey, string>>;
      const source = supplementalTranslations[language][key] ?? localized[key] ?? translations.en[key] ?? key;
      const rendered = values ? source.replace(/\{(\w+)\}/g, (_match: string, name: string) => String(values[name] ?? "")) : source;
      return normalizeBrandName(rendered);
    },
    formatCurrency: value => new Intl.NumberFormat(languageLocales[language], { style: "currency", currency: "LKR", currencyDisplay: "code", minimumFractionDigits: 2 }).format(value).replace("LKR", "Rs."),
    formatNumber: value => new Intl.NumberFormat(languageLocales[language]).format(value),
    formatDate: value => {
      const date = value instanceof Date ? value : new Date(value);
      return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(languageLocales[language], { day: "2-digit", month: "short", year: "numeric" }).format(date);
    },
    languageLabels,
  }), [language]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage must be used within LanguageProvider");
  return context;
}

const categoryNames: Record<Language, Record<string, string>> = {
  en: { "All products": "All products", Beverages: "Beverages", "Cooking Essentials": "Cooking Essentials", Dairy: "Dairy", Pantry: "Pantry", "Rice & Grains": "Rice & Grains", Snacks: "Snacks" },
  ta: { "All products": "அனைத்து தயாரிப்புகள்", Beverages: "பானங்கள்", "Cooking Essentials": "சமையல் அத்தியாவசியங்கள்", Dairy: "பால் பொருட்கள்", Pantry: "சமையலறை", "Rice & Grains": "அரிசி மற்றும் தானியங்கள்", Snacks: "சிற்றுண்டிகள்" },
  si: { "All products": "සියලු නිෂ්පාදන", Beverages: "පාන", "Cooking Essentials": "ඉවුම් පිහුම් අත්‍යවශ්‍ය", Dairy: "කිරි නිෂ්පාදන", Pantry: "මුළුතැන්ගෙය", "Rice & Grains": "සහල් සහ ධාන්‍ය", Snacks: "සුලු ආහාර" },
};

export function localizeCategory(category: string, language: Language) {
  return categoryNames[language][category] ?? category;
}

const statusNames: Record<Language, Record<string, string>> = {
  en: { active: "Active", pending: "Pending", suspended: "Suspended", processing: "Processing", shipped: "Shipped", delivered: "Delivered", submitted: "Submitted", approved: "Approved", dispatched: "Dispatched", rejected: "Rejected", cancelled: "Cancelled" },
  ta: { active: "செயலில்", pending: "நிலுவையில்", suspended: "இடைநிறுத்தப்பட்டது", processing: "செயலாக்கத்தில்", shipped: "அனுப்பப்பட்டது", delivered: "வழங்கப்பட்டது", submitted: "சமர்ப்பிக்கப்பட்டது", approved: "அங்கீகரிக்கப்பட்டது", dispatched: "அனுப்பப்பட்டது", rejected: "நிராகரிக்கப்பட்டது", cancelled: "ரத்து செய்யப்பட்டது" },
  si: { active: "සක්‍රීය", pending: "පොරොත්තුවේ", suspended: "අත්හිටුවා ඇත", processing: "සැකසෙමින්", shipped: "යවා ඇත", delivered: "බෙදා හරින ලදී", submitted: "ඉදිරිපත් කළා", approved: "අනුමතයි", dispatched: "යවා ඇත", rejected: "ප්‍රතික්ෂේපිතයි", cancelled: "අවලංගුයි" },
};

export function localizeStatus(status: string, language: Language) {
  return statusNames[language][status.toLowerCase()] ?? status;
}

export function LanguageSwitcher() {
  const { language, setLanguage, t, languageLabels: labels } = useLanguage();
  const [switching, setSwitching] = useState(false);
  const transitionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (transitionTimer.current) clearTimeout(transitionTimer.current);
  }, []);

  function handleLanguageChange(next: Language) {
    if (next === language) return;
    setSwitching(true);
    document.documentElement.dataset.languageSwitching = "true";
    setLanguage(next);
    if (transitionTimer.current) clearTimeout(transitionTimer.current);
    transitionTimer.current = setTimeout(() => {
      delete document.documentElement.dataset.languageSwitching;
      setSwitching(false);
    }, 220);
  }

  return (
    <label className={`languageSwitcher${switching ? " isSwitching" : ""}`}>
      <span className="srOnly">{t("language")}</span>
      <select value={language} onChange={event => handleLanguageChange(event.target.value as Language)} aria-label={t("language")} aria-busy={switching}>
        {(Object.keys(labels) as Language[]).map(option => <option key={option} value={option}>{labels[option]}</option>)}
      </select>
    </label>
  );
}
