import { describe, expect, it } from "vitest";
import { ADMIN_SUPPLIES_PAGE_SIZE, getAdminOrderPage } from "./pagination";

describe("admin order pagination", () => {
  it("returns eight orders per page and clamps requested page", () => {
    const orders = Array.from({ length: 9 }, (_, index) => `order-${index + 1}`);

    expect(getAdminOrderPage(orders, 1)).toEqual({ items: orders.slice(0, 8), page: 1, totalPages: 2 });
    expect(getAdminOrderPage(orders, 2)).toEqual({ items: ["order-9"], page: 2, totalPages: 2 });
    expect(getAdminOrderPage(orders, 99)).toEqual({ items: ["order-9"], page: 2, totalPages: 2 });
  });

  it("keeps empty results on one stable page", () => {
    expect(getAdminOrderPage([], 4)).toEqual({ items: [], page: 1, totalPages: 1 });
  });
});

describe("admin supply pagination", () => {
  it("shows seven supplies per page and keeps global position", () => {
    const supplies = Array.from({ length: 15 }, (_, index) => `supply-${index + 1}`);

    expect(getAdminOrderPage(supplies, 1, ADMIN_SUPPLIES_PAGE_SIZE)).toEqual({ items: supplies.slice(0, 7), page: 1, totalPages: 3 });
    expect(getAdminOrderPage(supplies, 2, ADMIN_SUPPLIES_PAGE_SIZE)).toEqual({ items: supplies.slice(7, 14), page: 2, totalPages: 3 });
  });
});
