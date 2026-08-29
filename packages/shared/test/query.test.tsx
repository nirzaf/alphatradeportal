import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import QueryProvider, { createAppQueryClient } from "../src/query/QueryProvider";
import { queryKeys } from "../src/query/keys";

describe("shared query infrastructure", () => {
  it("provides a query client to the application subtree", () => {
    expect(() =>
      render(
        <QueryProvider>
          <span>content</span>
        </QueryProvider>,
      ),
    ).not.toThrow();
  });

  it("uses explicit bounded query and mutation defaults", () => {
    const options = createAppQueryClient().getDefaultOptions();

    expect(options.queries).toMatchObject({
      staleTime: 10_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    });
    expect(options.mutations?.retry).toBe(false);
  });

  it("keeps query keys typed and centrally discoverable", () => {
    expect(queryKeys.businessContent()).toEqual(["business-content"]);
    expect(queryKeys.portalData("buyer")).toEqual(["portal-data", "buyer"]);
    expect(queryKeys.portalData("staff")).toEqual(["portal-data", "staff"]);
  });
});
