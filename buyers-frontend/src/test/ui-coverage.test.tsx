import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LanguageProvider,
  type BusinessContent,
  type PortalData,
  type Product,
  type User,
} from "@alphatrade/shared";
import { BrowserRouter } from "react-router-dom";
import { CartProvider } from "@/contexts/CartContext";
import { CatalogSidebar } from "@/components/catalog/CatalogSidebar";
import { CatalogToolbar } from "@/components/catalog/CatalogToolbar";
import ProductDetailDrawer from "@/components/catalog/ProductDetailDrawer";
import BuyerDashboard from "@/components/dashboard/buyer/BuyerDashboard";
import PhoneEnrollmentScreen from "@/components/auth/PhoneEnrollmentScreen";
import ResetPasswordScreen from "@/components/auth/ResetPasswordScreen";
import AdminRedirectScreen from "@/components/auth/AdminRedirectScreen";
import PromoBanner from "@/components/catalog/PromoBanner";
import DeliveryPolicyModal from "@/components/common/DeliveryPolicyModal";
import SupplierAssuranceModal from "@/components/common/SupplierAssuranceModal";

const authMocks = vi.hoisted(() => ({
  sendPhoneOtp: vi.fn().mockResolvedValue(undefined),
  verifyPhoneOtp: vi.fn().mockResolvedValue(undefined),
  refreshUser: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
  resetPassword: vi.fn(),
}));

vi.mock("@alphatrade/shared/auth", () => ({
  authClient: { resetPassword: authMocks.resetPassword },
  isAuthServiceUnavailable: (cause: unknown) => cause instanceof TypeError,
  PASSWORD_MAX_LENGTH: 20,
  PASSWORD_MIN_LENGTH: 8,
  sendPhoneOtp: authMocks.sendPhoneOtp,
  verifyPhoneOtp: authMocks.verifyPhoneOtp,
  useAuth: () => authMocks,
}));

const products: Product[] = [
  {
    id: 1,
    sku: "TEA",
    name: "Ceylon Tea",
    category: "Beverages",
    pack: "case",
    priceUnit: "each",
    price: 100,
    stock: 3,
    image: "/tea.png",
    images: ["/tea.png", "/tea-alt.png"],
    min: 1,
  },
];

const buyerUser: Pick<User, "name"> & Partial<Pick<User, "role">> = {
  name: "Trade Buyer",
  role: "buyer",
};
const buyerPortalData: PortalData = {
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  orders: [],
  stats: null,
  unreadNotifications: 0,
};
const buyerBusinessContent = {} as BusinessContent;
const savedProduct: Product = {
  ...products[0],
  id: 75,
  name: "Saved product 75",
  localized: {
    ta: { name: "சேமித்த தேநீர்" },
    si: { name: "සුරැකි තේ" },
  },
  categoryLocalized: {
    en: "Beverages",
    ta: "பானங்கள்",
    si: "පාන වර්ග",
  },
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("buyer UI release coverage", () => {
  it("renders the collapsed catalog shortcuts", () => {
    render(
      <LanguageProvider>
        <CatalogSidebar
          categories={["Beverages"]}
          categoryCounts={{ Beverages: 1 }}
          selectedCategory="All products"
          totalCount={1}
          favoritesCount={0}
          onSelectCategory={vi.fn()}
          inStockOnly={false}
          onToggleInStockOnly={vi.fn()}
          inStockCount={1}
          specialOffersOnly={false}
          onToggleSpecialOffersOnly={vi.fn()}
          offerCount={0}
          onDeliveryPolicy={vi.fn()}
          mobileOpen={false}
          onCloseMobile={vi.fn()}
          collapsed
          onToggleCollapsed={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect(screen.getByRole("button", { name: /All products/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Favourites/i })).toBeTruthy();
  });

  it("sorts Buyer catalog categories by product count while preserving the hierarchy", () => {
    const categoryHierarchy = [
      {
        id: 1,
        name: "ZEBRA",
        localized: { en: "Zebra" },
        parentId: null,
        depth: 1,
        path: ["ZEBRA"],
        ancestorIds: [],
      },
      {
        id: 2,
        name: "ALPHA",
        localized: { en: "Alpha" },
        parentId: null,
        depth: 1,
        path: ["ALPHA"],
        ancestorIds: [],
      },
      {
        id: 3,
        name: "LOW",
        localized: { en: "Low" },
        parentId: null,
        depth: 1,
        path: ["LOW"],
        ancestorIds: [],
      },
      {
        id: 4,
        name: "SMALL",
        localized: { en: "Small" },
        parentId: 2,
        depth: 2,
        path: ["ALPHA", "SMALL"],
        ancestorIds: [2],
      },
      {
        id: 5,
        name: "LARGE",
        localized: { en: "Large" },
        parentId: 2,
        depth: 2,
        path: ["ALPHA", "LARGE"],
        ancestorIds: [2],
      },
    ];
    const categoryCounts = { ZEBRA: 7, ALPHA: 7, LOW: 2, SMALL: 1, LARGE: 4 };
    const view = render(
      <LanguageProvider>
        <>
          <CatalogSidebar
            categories={["ZEBRA", "ALPHA", "LOW", "SMALL", "LARGE"]}
            categoryHierarchy={categoryHierarchy}
            categoryCounts={categoryCounts}
            selectedCategory="All products"
            totalCount={16}
            onSelectCategory={vi.fn()}
            inStockOnly={false}
            onToggleInStockOnly={vi.fn()}
            inStockCount={16}
            specialOffersOnly={false}
            onToggleSpecialOffersOnly={vi.fn()}
            offerCount={0}
            onDeliveryPolicy={vi.fn()}
            mobileOpen={false}
            onCloseMobile={vi.fn()}
            collapsed={false}
            onToggleCollapsed={vi.fn()}
          />
          <CatalogToolbar
            category="All products"
            totalCount={16}
            itemsCount={16}
            searchQuery=""
            onSearchChange={vi.fn()}
            sort="Featured"
            onSortChange={vi.fn()}
            onOpenMobileFilters={vi.fn()}
            categories={["ZEBRA", "ALPHA", "LOW", "SMALL", "LARGE"]}
            categoryHierarchy={categoryHierarchy}
            categoryCounts={categoryCounts}
            onSelectCategory={vi.fn()}
          />
        </>
      </LanguageProvider>,
    );

    const navigation = screen.getByRole("navigation", { name: "Categories" });
    const categoryList = navigation.querySelector(":scope > ul");
    const directLabels = (list: Element | null) =>
      Array.from(list?.children ?? []).map((item) => {
        const categoryButton = item.querySelector("button.group");
        return categoryButton?.textContent?.replace(/\d+$/, "").trim();
      });

    expect(directLabels(categoryList)).toEqual(["Alpha", "Zebra", "Low"]);
    fireEvent.click(screen.getByRole("button", { name: "Expand or collapse Alpha" }));
    const alphaRow = Array.from(categoryList?.children ?? []).find((item) =>
      item.querySelector("button.group")?.textContent?.includes("Alpha"),
    );
    expect(directLabels(alphaRow?.querySelector("ul") ?? null)).toEqual(["Large", "Small"]);

    const categoryChips = view.container.querySelector('div[aria-label="Categories"]');
    const chipLabels = Array.from(categoryChips?.querySelectorAll("button") ?? [])
      .slice(2)
      .map((button) => button.textContent?.replace(/\d+$/, "").trim());
    expect(chipLabels).toEqual(["Alpha", "Zebra", "Alpha › Large", "Low", "Alpha › Small"]);
  });

  it("searches collapsed category branches across locales and keeps the delivery link outside the list", () => {
    const onSelectCategory = vi.fn();
    const categoryHierarchy = [
      {
        id: 10,
        name: "STATIONARY",
        localized: { en: "Stationery", ta: "எழுதுபொருட்கள்", si: "ලිපිද්‍රව්‍ය" },
        parentId: null,
        depth: 1,
        path: ["STATIONARY"],
        ancestorIds: [],
      },
      {
        id: 11,
        name: "HIGHLIGHTER",
        localized: { en: "Highlighter", ta: "வண்ணக் குறியிடி", si: "හයිලයිටර්" },
        parentId: 10,
        depth: 2,
        path: ["STATIONARY", "HIGHLIGHTER"],
        ancestorIds: [10],
      },
    ];
    render(
      <LanguageProvider>
        <CatalogSidebar
          categories={["STATIONARY", "HIGHLIGHTER"]}
          categoryHierarchy={categoryHierarchy}
          categoryCounts={{ STATIONARY: 6, HIGHLIGHTER: 6 }}
          selectedCategory="All products"
          totalCount={6}
          onSelectCategory={onSelectCategory}
          inStockOnly={false}
          onToggleInStockOnly={vi.fn()}
          inStockCount={5}
          specialOffersOnly={false}
          onToggleSpecialOffersOnly={vi.fn()}
          offerCount={2}
          onDeliveryPolicy={vi.fn()}
          mobileOpen={false}
          onCloseMobile={vi.fn()}
          collapsed={false}
          onToggleCollapsed={vi.fn()}
        />
      </LanguageProvider>,
    );

    const navigation = screen.getByRole("navigation", { name: "Categories" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search categories" }), {
      target: { value: "හයිලයිටර්" },
    });
    const result = within(navigation).getByRole("button", { name: /Highlighter/ });
    expect(result.textContent).toContain("Stationery › Highlighter");
    expect(onSelectCategory).not.toHaveBeenCalled();
    expect(within(navigation).queryByText("No matching categories.")).toBeNull();
    expect(within(navigation).queryByRole("button", { name: /View delivery policy/i })).toBeNull();
    expect(screen.getByRole("button", { name: /View delivery policy/i })).toBeTruthy();

    fireEvent.click(result);
    expect(onSelectCategory).toHaveBeenCalledWith("HIGHLIGHTER");
    expect(
      screen
        .getByRole("button", { name: "Expand or collapse Stationery" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("keeps category expansion separate from selection and reports empty category searches", () => {
    const onSelectCategory = vi.fn();
    const categoryHierarchy = [
      {
        id: 20,
        name: "STATIONARY",
        localized: { en: "Stationery" },
        parentId: null,
        depth: 1,
        path: ["STATIONARY"],
        ancestorIds: [],
      },
      {
        id: 21,
        name: "HIGHLIGHTER",
        localized: { en: "Highlighter" },
        parentId: 20,
        depth: 2,
        path: ["STATIONARY", "HIGHLIGHTER"],
        ancestorIds: [20],
      },
    ];
    const view = render(
      <LanguageProvider>
        <CatalogSidebar
          categories={["STATIONARY", "HIGHLIGHTER"]}
          categoryHierarchy={categoryHierarchy}
          categoryCounts={{ STATIONARY: 1, HIGHLIGHTER: 1 }}
          selectedCategory="All products"
          totalCount={1}
          onSelectCategory={onSelectCategory}
          inStockOnly={false}
          onToggleInStockOnly={vi.fn()}
          inStockCount={1}
          specialOffersOnly={false}
          onToggleSpecialOffersOnly={vi.fn()}
          offerCount={0}
          onDeliveryPolicy={vi.fn()}
          mobileOpen={false}
          onCloseMobile={vi.fn()}
          collapsed={false}
          onToggleCollapsed={vi.fn()}
        />
      </LanguageProvider>,
    );

    const search = screen.getByRole("searchbox", { name: "Search categories" });
    fireEvent.change(search, { target: { value: "does not exist" } });
    const navigation = screen.getByRole("navigation", { name: "Categories" });
    expect(within(navigation).getByRole("status").textContent).toBe("No matching categories.");
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    fireEvent.click(screen.getByRole("button", { name: "Expand or collapse Stationery" }));
    expect(screen.getByRole("button", { name: /Highlighter/ })).toBeTruthy();
    expect(onSelectCategory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Expand or collapse Stationery" }));
    expect(
      screen
        .getByRole("button", { name: "Expand or collapse Stationery" })
        .getAttribute("aria-expanded"),
    ).toBe("false");

    view.rerender(
      <LanguageProvider>
        <CatalogSidebar
          categories={["STATIONARY", "HIGHLIGHTER"]}
          categoryHierarchy={categoryHierarchy.map((node) => ({ ...node }))}
          categoryCounts={{ STATIONARY: 1, HIGHLIGHTER: 1 }}
          selectedCategory="All products"
          totalCount={1}
          onSelectCategory={onSelectCategory}
          inStockOnly={false}
          onToggleInStockOnly={vi.fn()}
          inStockCount={1}
          specialOffersOnly={false}
          onToggleSpecialOffersOnly={vi.fn()}
          offerCount={0}
          onDeliveryPolicy={vi.fn()}
          mobileOpen={false}
          onCloseMobile={vi.fn()}
          collapsed={false}
          onToggleCollapsed={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect(
      screen
        .getByRole("button", { name: "Expand or collapse Stationery" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("keeps mobile filters expanded and restores focus through a nested policy dialog and Escape", async () => {
    const onToggleStock = vi.fn();
    const onToggleOffers = vi.fn();
    const onSelectCategory = vi.fn();
    const previousOverflow = document.body.style.overflow;
    function MobileFilters() {
      const [open, setOpen] = useState(false);
      const [policyOpen, setPolicyOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open filters</button>
          <CatalogSidebar
            categories={["Beverages"]}
            categoryCounts={{ Beverages: 1 }}
            selectedCategory="All products"
            totalCount={1}
            favoritesCount={0}
            onSelectCategory={onSelectCategory}
            inStockOnly={false}
            onToggleInStockOnly={onToggleStock}
            inStockCount={1}
            specialOffersOnly={false}
            onToggleSpecialOffersOnly={onToggleOffers}
            offerCount={0}
            onDeliveryPolicy={() => setPolicyOpen(true)}
            mobileOpen={open}
            onCloseMobile={() => setOpen(false)}
            collapsed
            onToggleCollapsed={vi.fn()}
          />
          {policyOpen && (
            <DeliveryPolicyModal
              onClose={() => setPolicyOpen(false)}
              content={{ delivery_free_threshold: 100000 } as BusinessContent}
            />
          )}
        </>
      );
    }
    render(
      <LanguageProvider>
        <MobileFilters />
      </LanguageProvider>,
    );
    const trigger = screen.getByRole("button", { name: "Open filters" });
    trigger.focus();
    fireEvent.click(trigger);
    const drawer = screen.getByRole("dialog", { name: "Categories" });
    await waitFor(() => expect(document.activeElement).toBe(drawer));
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.click(within(drawer).getByRole("checkbox", { name: /In stock/ }));
    fireEvent.click(within(drawer).getByRole("checkbox", { name: /Special offers/ }));
    expect(onToggleStock).toHaveBeenCalledWith(true);
    expect(onToggleOffers).toHaveBeenCalledWith(true);
    const close = within(drawer).getByRole("button", { name: "Close filters" });
    const policy = within(drawer).getByRole("button", { name: "View delivery policy" });
    const results = within(drawer).getByRole("button", { name: "Show products (1)" });
    close.focus();
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(results);
    fireEvent.keyDown(results, { key: "Tab" });
    expect(document.activeElement).toBe(close);

    policy.focus();
    fireEvent.click(policy);
    const policyDialog = screen.getByRole("dialog", { name: "Delivery & shipping policy" });
    await waitFor(() => expect(document.activeElement).toBe(policyDialog));
    fireEvent.keyDown(policyDialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Delivery & shipping policy" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Categories" })).toBe(drawer);
    expect(document.activeElement).toBe(policy);
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(policy, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe(previousOverflow);

    fireEvent.click(trigger);
    const category = within(screen.getByRole("dialog", { name: "Categories" })).getByRole(
      "button",
      { name: /Beverages/ },
    );
    category.focus();
    fireEvent.click(category);
    expect(onSelectCategory).toHaveBeenCalledWith("Beverages");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("waits 60 seconds before resending enrollment OTP and clears the previous code", async () => {
    vi.useFakeTimers();
    render(
      <LanguageProvider>
        <PhoneEnrollmentScreen />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Mobile number" }), {
      target: { value: "0771234567" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), {
      target: { value: "123456" },
    });
    const resend = screen.getByRole("button", { name: "Resend in 60s" }) as HTMLButtonElement;
    expect(resend.disabled).toBe(true);
    fireEvent.click(resend);
    expect(authMocks.sendPhoneOtp).toHaveBeenCalledTimes(1);
    for (let second = 0; second < 59; second++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    }
    expect(
      (screen.getByRole("button", { name: "Resend in 1s" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    });
    expect(authMocks.sendPhoneOtp.mock.calls).toEqual([["0771234567"], ["0771234567"]]);
    expect(
      (screen.getByRole("textbox", { name: "Verification code" }) as HTMLInputElement).value,
    ).toBe("");
    expect(
      (screen.getByRole("button", { name: "Resend in 60s" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("changes enrollment number without bypassing cooldown or carrying over the old OTP", async () => {
    vi.useFakeTimers();
    render(
      <LanguageProvider>
        <PhoneEnrollmentScreen />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Mobile number" }), {
      target: { value: "0771234567" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Use another mobile number" }));
    const phone = screen.getByRole("textbox", { name: "Mobile number" }) as HTMLInputElement;
    expect(phone.disabled).toBe(false);
    expect(screen.queryByRole("textbox", { name: "Verification code" })).toBeNull();
    fireEvent.change(phone, { target: { value: "0719876543" } });
    const send = screen.getByRole("button", {
      name: "Send verification code",
    }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.submit(send.closest("form")!);
    expect(authMocks.sendPhoneOtp).toHaveBeenCalledTimes(1);
    for (let second = 0; second < 60; second++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    }
    expect(send.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(send);
    });
    expect(authMocks.sendPhoneOtp.mock.calls).toEqual([["0771234567"], ["0719876543"]]);
    expect(
      (screen.getByRole("textbox", { name: "Verification code" }) as HTMLInputElement).value,
    ).toBe("");
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), {
      target: { value: "654321" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Verify and continue" }));
    });
    expect(authMocks.verifyPhoneOtp).toHaveBeenCalledWith("0719876543", "654321", true);
  });

  it("renders product image navigation and authentication recovery shells", () => {
    render(
      <LanguageProvider>
        <CartProvider products={products}>
          <ProductDetailDrawer product={products[0]} onClose={vi.fn()} />
        </CartProvider>
      </LanguageProvider>,
    );
    expect(screen.getByRole("list", { name: /product images/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("listitem", { name: /Product image 2/i }));

    cleanup();
    render(
      <LanguageProvider>
        <PhoneEnrollmentScreen />
      </LanguageProvider>,
    );
    expect(screen.getByRole("link", { name: "ALPHA TRADE CENTRE" })).toBeTruthy();

    cleanup();
    render(
      <LanguageProvider>
        <ResetPasswordScreen />
      </LanguageProvider>,
    );
    expect(screen.getByRole("link", { name: /Back to sign in/i })).toBeTruthy();
  });

  it("keeps Buyer reset errors safe and distinguishes an unreachable auth service", async () => {
    window.history.replaceState({}, "", "/reset-password?token=reset-token");
    authMocks.resetPassword.mockResolvedValueOnce({ error: { message: "Private reset details" } });
    render(
      <LanguageProvider>
        <ResetPasswordScreen />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "NewPassword12!" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "NewPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect((await screen.findByRole("alert")).textContent).toBeTruthy();
    expect(screen.queryByText("Private reset details")).toBeNull();

    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Update password" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    authMocks.resetPassword.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "We couldn't reach the sign-in service",
    );
  });

  it("uses the wholesale fallback when the storefront campaign image fails", () => {
    render(
      <LanguageProvider>
        <PromoBanner
          storefront
          imageUrl="/promotion.webp"
          fallback={<h1>Wholesale introduction</h1>}
        />
      </LanguageProvider>,
    );
    const campaign = screen.getByRole("region", { name: "Special Promotion" });
    const image = campaign.querySelector("img");
    if (!image) throw new Error("Expected campaign artwork");
    fireEvent.error(image);
    expect(screen.getByRole("heading", { name: "Wholesale introduction" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Special Promotion" })).toBeNull();
    cleanup();
  });

  it("renders safe promotional banner states and the admin redirect sign-out action", () => {
    const onCtaClick = vi.fn();
    const { rerender } = render(
      <LanguageProvider>
        <PromoBanner imageUrl="/promotion.webp" onCtaClick={onCtaClick} />
      </LanguageProvider>,
    );
    expect(screen.getByRole("region", { name: "Special Promotion" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Shop now/i })).toBeNull();

    rerender(
      <LanguageProvider>
        <PromoBanner
          imageUrl="/promotion.webp"
          title="Special tea offer"
          subtitle="This week only"
          ctaText="Browse offers"
          onCtaClick={onCtaClick}
        />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Browse offers/i }));
    expect(onCtaClick).toHaveBeenCalledOnce();

    cleanup();
    render(
      <LanguageProvider>
        <AdminRedirectScreen />
      </LanguageProvider>,
    );
    expect(screen.getByRole("link", { name: "ADMIN CONSOLE" }).getAttribute("href")).toBe(
      "http://localhost:5174",
    );
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    expect(authMocks.logout).toHaveBeenCalledOnce();
  });

  it("renders and closes the buyer policy dialogs", () => {
    const onClose = vi.fn();
    const content = {
      delivery_enabled: true,
      free_delivery_enabled: true,
      pickup_enabled: true,
      delivery_free_threshold: 100000,
      delivery_headline: "Islandwide delivery",
      delivery_coverage: "Sri Lanka",
      delivery_metro_dispatch: "24 hours",
      delivery_outstation_dispatch: "48 hours",
      delivery_self_pickup: "Available",
      supplier_assurance_description: "Verified",
      warehouse_quality_message: "Inspected",
      damaged_replacement_description: "Replaced",
      batch_traceability_description: "Tracked",
    } as never;
    render(
      <LanguageProvider>
        <DeliveryPolicyModal onClose={onClose} content={content} />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(onClose).toHaveBeenCalledOnce();
    cleanup();
    render(
      <LanguageProvider>
        <SupplierAssuranceModal onClose={onClose} content={content} />
      </LanguageProvider>,
    );
    expect(screen.getByText("Verified")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("[NAV-BUYER-011] renders saved-product loading and error states", () => {
    window.history.replaceState(null, "", "/?buyerSection=saved");
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
          favoriteIds={[75]}
          favoriteProducts={[]}
          favoriteProductsLoading
        />
      </BrowserRouter>,
      { wrapper: LanguageProvider },
    );
    expect(screen.getByRole("status")).toBeTruthy();

    cleanup();
    window.history.replaceState(null, "", "/?buyerSection=saved");
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
          favoriteIds={[75]}
          favoriteProducts={[]}
          favoriteProductsError
        />
      </BrowserRouter>,
      { wrapper: LanguageProvider },
    );
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("[NAV-BUYER-009] renders empty and populated saved products", () => {
    window.history.replaceState(null, "", "/?view=buyer&buyerSection=saved&keep=1&buyerOrder=AT-1");
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
        />
      </BrowserRouter>,
      { wrapper: LanguageProvider },
    );
    expect(screen.getByText("No saved products")).toBeTruthy();
    const browseCatalog = screen.getByRole("link", { name: /Browse catalog/i });
    expect(browseCatalog.tagName).toBe("A");
    const browseSearch = new URL(browseCatalog.getAttribute("href")!, window.location.href)
      .searchParams;
    expect(browseSearch.get("buyerSection")).toBeNull();
    expect(browseSearch.get("buyerOrder")).toBeNull();
    expect(browseSearch.get("keep")).toBe("1");

    cleanup();
    window.history.replaceState(null, "", "/?buyerSection=saved");
    const onOpenProduct = vi.fn();
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
          favoriteIds={[savedProduct.id]}
          favoriteProducts={[savedProduct]}
          onOpenProduct={onOpenProduct}
        />
      </BrowserRouter>,
      { wrapper: LanguageProvider },
    );
    fireEvent.click(screen.getByRole("button", { name: /Product details: Saved product 75/i }));
    expect(onOpenProduct).toHaveBeenCalledWith(savedProduct);

    cleanup();
    window.history.replaceState(null, "", "/?buyerSection=saved");
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
          favoriteIds={[savedProduct.id]}
          favoriteProducts={[]}
        />
      </BrowserRouter>,
      { wrapper: LanguageProvider },
    );
    expect(screen.getByText(/saved products are currently unavailable/)).toBeTruthy();
  });

  it.each([
    { language: "ta" as const, name: "சேமித்த தேநீர்", category: "பானங்கள்" },
    { language: "si" as const, name: "සුරැකි තේ", category: "පාන වර්ග" },
  ])(
    "[NAV-BUYER-010] localizes saved product cards ($language)",
    ({ language, name, category }) => {
      window.history.replaceState(null, "", "/?buyerSection=saved");
      const onOpenProduct = vi.fn();
      render(
        <BrowserRouter>
          <BuyerDashboard
            user={buyerUser}
            portalData={buyerPortalData}
            isFetching={false}
            setTrackingOrder={vi.fn()}
            businessContent={buyerBusinessContent}
            favoriteIds={[savedProduct.id]}
            favoriteProducts={[savedProduct]}
            onOpenProduct={onOpenProduct}
          />
        </BrowserRouter>,
        {
          wrapper: ({ children }) => (
            <LanguageProvider fixedLanguage={language}>{children}</LanguageProvider>
          ),
        },
      );

      expect(screen.getByText(name)).toBeTruthy();
      expect(screen.getByText(category)).toBeTruthy();
      const productButton = screen.getByRole("button", { name: new RegExp(name) });
      expect(productButton).toBeTruthy();
      fireEvent.click(productButton);
      expect(onOpenProduct).toHaveBeenCalledWith(savedProduct);
      expect(screen.queryByText("Saved product 75")).toBeNull();
    },
  );

  it("keeps a localized saved-product name when its category falls back to English", () => {
    window.history.replaceState(null, "", "/?buyerSection=saved");
    const fallbackProduct: Product = {
      ...savedProduct,
      categoryLocalized: { en: "Beverages" },
    };
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
          favoriteIds={[fallbackProduct.id]}
          favoriteProducts={[fallbackProduct]}
          onOpenProduct={vi.fn()}
        />
      </BrowserRouter>,
      {
        wrapper: ({ children }) => (
          <LanguageProvider fixedLanguage="ta">{children}</LanguageProvider>
        ),
      },
    );

    expect(screen.getByText("சேமித்த தேநீர்")).toBeTruthy();
    expect(screen.getByText("Beverages")).toBeTruthy();
    expect(screen.queryByText("Saved product 75")).toBeNull();
  });
});
