import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import App from "./App";

// Dev-only browser preview seeder (?demo=1) for offline POS verification
if (import.meta.env.DEV && typeof window !== "undefined") {
  const params = new URLSearchParams(window.location.search);
  if (params.get("demo") === "1" || params.get("demo") === "reset") {
    if (params.get("demo") === "reset") {
      ["products", "clients", "receipts", "mutations"].forEach((k) =>
        window.localStorage.removeItem(`doneasap_pos_${k}`)
      );
    }
    const now = new Date().toISOString();
    window.localStorage.setItem("doneasap_desktop_token", "offline-demo-token");
    window.localStorage.setItem(
      "doneasap_pos_meta",
      JSON.stringify({
        cached_user_json: JSON.stringify({
          id: "u-demo-1",
          name: "Gabriel Cashier",
          email: "gabriel@doneasap.app",
          role: "owner",
          organizationName: "Techado Shop",
          onboardingCompleted: true,
          emailVerified: true,
        }),
        cached_entitlement_json: JSON.stringify({
          hasAccess: true,
          accessMode: "active",
          planName: "Growth",
          planTier: "growth",
          billingProvider: "web",
          status: "active",
          daysRemaining: 30,
          verifiedAt: now,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        }),
      })
    );
    if (!window.localStorage.getItem("doneasap_pos_products")) {
      window.localStorage.setItem(
        "doneasap_pos_products",
        JSON.stringify([
          {
            id: "p-1",
            name: "USB-C Fast Charger",
            sku: "CHG-01",
            category: "Accessories",
            unit_price: 25,
            currency: "USD",
            track_inventory: 1,
            stock_quantity: 12,
            low_stock_threshold: 3,
            unit_label: "pcs",
            updated_at: now,
          },
          {
            id: "p-2",
            name: "Wireless Earbuds Pro",
            sku: "EAR-02",
            category: "Audio",
            unit_price: 65,
            currency: "USD",
            track_inventory: 1,
            stock_quantity: 8,
            low_stock_threshold: 2,
            unit_label: "pcs",
            updated_at: now,
          },
          {
            id: "p-3",
            name: "Screen Protector Glass",
            sku: "SCR-03",
            category: "Accessories",
            unit_price: 10,
            currency: "USD",
            track_inventory: 1,
            stock_quantity: 30,
            low_stock_threshold: 5,
            unit_label: "pcs",
            updated_at: now,
          },
        ])
      );
    }
    if (!window.localStorage.getItem("doneasap_pos_clients")) {
      window.localStorage.setItem(
        "doneasap_pos_clients",
        JSON.stringify([
          {
            id: "c-1",
            name: "John Walkin",
            email: "john@example.com",
            phone: "+260977123456",
          },
        ])
      );
    }
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
