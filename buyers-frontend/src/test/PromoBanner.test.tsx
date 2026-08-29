import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import { PromoBanner } from "@/components/catalog/PromoBanner";

afterEach(() => {
  cleanup();
});

describe("PromoBanner component", () => {
  it("does not render when imageUrl is empty or whitespace", () => {
    const { container } = render(
      <LanguageProvider>
        <PromoBanner imageUrl="" />
      </LanguageProvider>,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders a full-width promotional banner image with accessibility attributes", () => {
    render(
      <LanguageProvider>
        <PromoBanner
          imageUrl="https://cdn.alphatrade.lk/banners/seasonal-sale.jpg"
          title="Grand Seasonal Sale"
          subtitle="Get up to 25% off on all wholesale beverages"
          linkUrl="https://alphatrade.lk/offers"
          ctaText="Explore Deals"
        />
      </LanguageProvider>,
    );

    const bannerRegion = screen.getByRole("region", { name: "Grand Seasonal Sale" });
    expect(bannerRegion).toBeTruthy();

    const bannerImage = screen.getByRole("img", { name: "Grand Seasonal Sale" });
    expect(bannerImage).toBeTruthy();
    expect((bannerImage as HTMLImageElement).src).toContain("seasonal-sale.jpg");

    expect(screen.getByText("Grand Seasonal Sale")).toBeTruthy();
    expect(screen.getByText("Get up to 25% off on all wholesale beverages")).toBeTruthy();
    expect(screen.getByText("Explore Deals")).toBeTruthy();
  });

  it("renders without overlay when no text or link is provided", () => {
    render(
      <LanguageProvider>
        <PromoBanner imageUrl="https://cdn.alphatrade.lk/banners/simple-banner.jpg" />
      </LanguageProvider>,
    );

    const bannerImage = screen.getByRole("img");
    expect(bannerImage).toBeTruthy();
    expect((bannerImage as HTMLImageElement).src).toContain("simple-banner.jpg");
  });
});
