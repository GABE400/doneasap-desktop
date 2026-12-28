import { useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Mail,
  MessageCircle,
  Printer,
  Send,
  X,
} from "lucide-react";
import { apiFetch, openExternalUrl } from "../lib/api";
import { openSavedFile, revealSavedFile, saveFileToComputer } from "../lib/download";

export interface ReceiptPayload {
  receiptNumber: string;
  clientName: string;
  clientEmail?: string | null;
  clientPhone?: string | null;
  amount: number;
  currency: string;
  rail: string;
  createdAt: string;
  orgName?: string | null;
  cashTendered?: number | null;
  changeGiven?: number | null;
  items: Array<{ description: string; quantity: number; unitPrice: number }>;
}

interface ReceiptActionModalProps {
  receipt: ReceiptPayload;
  isOnline: boolean;
  onClose: () => void;
  closeLabel?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildOfflineReceiptHtml(r: ReceiptPayload): string {
  const rows =
    r.items.length > 0
      ? r.items
          .map(
            (it) =>
              `<tr><td style="padding:6px 0;border-bottom:1px solid #e5e7eb;">${escapeHtml(
                it.description
              )}</td><td style="padding:6px 0;border-bottom:1px solid #e5e7eb;text-align:center;">${
                it.quantity
              }</td><td style="padding:6px 0;border-bottom:1px solid #e5e7eb;text-align:right;">${escapeHtml(
                r.currency
              )} ${(it.quantity * it.unitPrice).toLocaleString()}</td></tr>`
          )
          .join("")
      : `<tr><td style="padding:6px 0;">Counter Sale</td><td style="text-align:center;">1</td><td style="text-align:right;">${escapeHtml(
          r.currency
        )} ${r.amount.toLocaleString()}</td></tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Receipt ${escapeHtml(r.receiptNumber)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding: 32px 16px;
      background: #f3f4f6;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: #111827;
    }
    .receipt-card {
      width: 100%;
      max-width: 380px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 16px;
      padding: 24px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
    }
    @media print {
      @page { margin: 8mm auto; }
      body { background: #ffffff; padding: 0; display: block; }
      .receipt-card {
        width: 80mm;
        max-width: 100%;
        margin: 0 auto;
        border: none;
        border-radius: 0;
        box-shadow: none;
        padding: 4mm;
      }
    }
  </style>
</head>
<body>
  <div class="receipt-card">
    <div style="text-align:center;border-bottom:2px dashed #d1d5db;padding-bottom:14px;margin-bottom:14px;">
      <div style="font-size:18px;font-weight:900;letter-spacing:-0.01em;">${escapeHtml(r.orgName || "DoneAsap Shop")}</div>
      <div style="font-family:monospace;font-size:13px;color:#4b5563;margin-top:4px;">${escapeHtml(
        r.receiptNumber
      )}</div>
      <div style="font-size:11px;color:#6b7280;margin-top:2px;">${escapeHtml(
        new Date(r.createdAt).toLocaleString()
      )}</div>
    </div>
    <div style="text-align:center;font-size:12px;color:#374151;margin-bottom:14px;line-height:1.6;">
      <div>Customer: <strong>${escapeHtml(r.clientName)}</strong></div>
      <div>Payment Method: <strong>${escapeHtml(r.rail)}</strong></div>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr><th style="text-align:left;padding-bottom:6px;border-bottom:2px solid #111827;">Item</th><th style="text-align:center;padding-bottom:6px;border-bottom:2px solid #111827;">Qty</th><th style="text-align:right;padding-bottom:6px;border-bottom:2px solid #111827;">Total</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="display:flex;justify-content:space-between;align-items:center;font-size:16px;font-weight:900;margin-top:16px;padding-top:10px;border-top:2px solid #111827;">
      <span>TOTAL PAID</span>
      <span>${escapeHtml(r.currency)} ${r.amount.toLocaleString()}</span>
    </div>
    ${
      typeof r.cashTendered === "number" && r.cashTendered > 0
        ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed #d1d5db;font-size:12px;color:#374151;line-height:1.7;">
            <div style="display:flex;justify-content:space-between;">
              <span>Cash Paid</span>
              <strong>${escapeHtml(r.currency)} ${r.cashTendered.toLocaleString()}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:13px;color:#047857;">
              <span><strong>Change Given</strong></span>
              <strong>${escapeHtml(r.currency)} ${Math.max(0, Number(r.changeGiven ?? Math.max(0, r.cashTendered - r.amount))).toLocaleString()}</strong>
            </div>
          </div>`
        : ""
    }
    <p style="text-align:center;font-size:11px;color:#6b7280;margin:20px 0 0;">Thank you for your business · Issued via DoneAsap POS</p>
  </div>
</body>
</html>`;
}

function buildPlainTextReceipt(r: ReceiptPayload): string {
  const itemLines =
    r.items.length > 0
      ? r.items
          .map(
            (it) =>
              `• ${it.quantity}x ${it.description} — ${r.currency} ${(
                it.quantity * it.unitPrice
              ).toLocaleString()}`
          )
          .join("\n")
      : `• Counter Sale — ${r.currency} ${r.amount.toLocaleString()}`;

  const cashBlock =
    typeof r.cashTendered === "number" && r.cashTendered > 0
      ? `\nCash Paid: ${r.currency} ${r.cashTendered.toLocaleString()}\nChange Given: ${r.currency} ${Math.max(
          0,
          Number(r.changeGiven ?? Math.max(0, r.cashTendered - r.amount))
        ).toLocaleString()}`
      : "";

  return `${r.orgName || "DoneAsap Shop"} — Payment Receipt\nReceipt #: ${r.receiptNumber}\nDate: ${new Date(
    r.createdAt
  ).toLocaleString()}\nCustomer: ${r.clientName}\nPayment Method: ${r.rail}\n\nItems:\n${itemLines}\n\nTOTAL PAID: ${r.currency} ${r.amount.toLocaleString()}${cashBlock}\n\nThank you for your business!`;
}

export function ReceiptActionModal({
  receipt,
  isOnline,
  onClose,
  closeLabel = "Done",
}: ReceiptActionModalProps) {
  const [channel, setChannel] = useState<"none" | "email" | "whatsapp">("none");
  const [toEmail, setToEmail] = useState(receipt.clientEmail || "");
  const [waPhone, setWaPhone] = useState(receipt.clientPhone || "");
  const [sendingEmail, setSendingEmail] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
    savedPath?: string;
  } | null>(null);

  // 100% Offline Download directly to the user's Downloads folder
  const handleDownloadOffline = async () => {
    if (downloading) return;
    setDownloading(true);
    setFeedback(null);
    const html = buildOfflineReceiptHtml(receipt);
    const res = await saveFileToComputer(
      `${receipt.receiptNumber}.html`,
      html,
      "text/html;charset=utf-8"
    );
    setDownloading(false);
    if (!res.ok) {
      setFeedback({
        type: "err",
        text: res.error || "Could not save receipt to your computer.",
      });
      return;
    }
    setFeedback({
      type: "ok",
      text: res.savedPath
        ? `Saved to ${res.savedPath}`
        : `Saved ${receipt.receiptNumber}.html to Downloads.`,
      savedPath: res.savedPath,
    });
  };

  // Email Dispatch via DoneAsap Backend (/api/email/send — Connected Gmail or DoneAsap Mail)
  const handleSendEmail = async () => {
    if (!isOnline) {
      setFeedback({ type: "err", text: "Internet required to email receipt (Download & Print work offline)." });
      return;
    }
    if (!toEmail.trim() || !toEmail.includes("@")) {
      setFeedback({ type: "err", text: "Enter a valid customer email address." });
      return;
    }
    setSendingEmail(true);
    setFeedback(null);
    const res = await apiFetch<{ provider?: string }>("/api/email/send", {
      method: "POST",
      body: JSON.stringify({
        to: toEmail.trim(),
        subject: `Receipt ${receipt.receiptNumber} from ${receipt.orgName || "DoneAsap"}`,
        text: buildPlainTextReceipt(receipt),
        html: buildOfflineReceiptHtml(receipt),
        documentType: "receipt",
      }),
    });
    setSendingEmail(false);
    if (!res.ok) {
      setFeedback({ type: "err", text: res.error || "Could not send email receipt." });
      return;
    }
    setFeedback({
      type: "ok",
      text: `Emailed to ${toEmail.trim()} via ${res.data?.provider || "DoneAsap Mail"}.`,
    });
    setChannel("none");
  };

  // WhatsApp Share (opens WhatsApp Desktop / Web with pre-filled receipt)
  const handleSendWhatsApp = async () => {
    const digits = waPhone.replace(/\D/g, "");
    const encoded = encodeURIComponent(buildPlainTextReceipt(receipt));
    const url = digits
      ? `https://wa.me/${digits}?text=${encoded}`
      : `https://wa.me/?text=${encoded}`;
    await openExternalUrl(url);
    setFeedback({ type: "ok", text: "Opened WhatsApp with receipt message ready to send." });
    setChannel("none");
  };

  return (
    <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl bg-[#0e1320] border border-white/10 p-6 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-white">Receipt · {receipt.receiptNumber}</h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Prominent Change-to-Give-Back Banner for Cashiers right after Checkout */}
        {typeof receipt.cashTendered === "number" &&
          receipt.cashTendered > 0 &&
          (receipt.changeGiven ?? Math.max(0, receipt.cashTendered - receipt.amount)) > 0 && (
            <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400/40 px-4 py-3 flex items-center justify-between gap-3 no-print">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                  Change to Give Back
                </p>
                <p className="text-[11px] text-emerald-200/80">
                  Cash Paid: {receipt.currency} {receipt.cashTendered.toLocaleString()}
                </p>
              </div>
              <p className="text-2xl font-black text-emerald-300 font-mono">
                {receipt.currency}{" "}
                {(
                  receipt.changeGiven ?? Math.max(0, receipt.cashTendered - receipt.amount)
                ).toLocaleString()}
              </p>
            </div>
          )}

        {/* Printable 80mm Receipt Card (Centered) */}
        <div
          id="printable-receipt"
          className="w-full max-w-[340px] mx-auto bg-white text-slate-950 rounded-2xl p-5 space-y-3 shadow-lg"
        >
          <div className="text-center border-b border-dashed border-slate-300 pb-3">
            <p className="text-base font-black">{receipt.orgName || "DoneAsap Shop"}</p>
            <p className="text-xs font-mono text-slate-600">{receipt.receiptNumber}</p>
            <p className="text-[11px] text-slate-500">
              {new Date(receipt.createdAt).toLocaleString()}
            </p>
          </div>
          <div className="text-xs text-center space-y-0.5 text-slate-700">
            <p>
              Customer: <strong className="text-slate-950">{receipt.clientName}</strong>
            </p>
            <p>
              Payment: <strong className="text-slate-950">{receipt.rail}</strong>
            </p>
          </div>
          <div className="border-t border-b border-dashed border-slate-300 py-2 space-y-1 text-xs">
            {receipt.items.length > 0 ? (
              receipt.items.map((it, idx) => (
                <div key={idx} className="flex justify-between gap-2">
                  <span>
                    {it.quantity}× {it.description}
                  </span>
                  <span className="font-mono font-bold">
                    {receipt.currency} {(it.quantity * it.unitPrice).toLocaleString()}
                  </span>
                </div>
              ))
            ) : (
              <div className="flex justify-between">
                <span>Counter Sale</span>
                <span className="font-mono font-bold">
                  {receipt.currency} {receipt.amount.toLocaleString()}
                </span>
              </div>
            )}
          </div>
          <div className="flex justify-between text-sm font-black">
            <span>TOTAL PAID</span>
            <span>
              {receipt.currency} {receipt.amount.toLocaleString()}
            </span>
          </div>
          {typeof receipt.cashTendered === "number" && receipt.cashTendered > 0 && (
            <div className="border-t border-dashed border-slate-300 pt-2 space-y-0.5 text-xs text-slate-700">
              <div className="flex justify-between">
                <span>Cash Paid</span>
                <span className="font-mono font-bold text-slate-950">
                  {receipt.currency} {receipt.cashTendered.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between font-bold text-emerald-700">
                <span>Change Given</span>
                <span className="font-mono">
                  {receipt.currency}{" "}
                  {Math.max(
                    0,
                    Number(receipt.changeGiven ?? Math.max(0, receipt.cashTendered - receipt.amount))
                  ).toLocaleString()}
                </span>
              </div>
            </div>
          )}
          <p className="text-[10px] text-center text-slate-500 pt-1">
            Thank you for shopping with us · DoneAsap POS
          </p>
        </div>

        {feedback && (
          <div
            className={`p-2.5 rounded-xl text-xs space-y-2 ${
              feedback.type === "ok"
                ? "bg-emerald-500/15 border border-emerald-500/30 text-emerald-300"
                : "bg-red-500/15 border border-red-500/30 text-red-300"
            }`}
          >
            <div className="flex items-start gap-2">
              {feedback.type === "ok" && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
              <span className="break-all">{feedback.text}</span>
            </div>
            {feedback.savedPath && (
              <div className="flex items-center gap-2 pl-6">
                <button
                  type="button"
                  onClick={() => openSavedFile(feedback.savedPath!)}
                  className="px-2.5 py-1 rounded-lg bg-emerald-400/20 hover:bg-emerald-400/30 text-emerald-200 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" /> Open Receipt
                </button>
                <button
                  type="button"
                  onClick={() => revealSavedFile(feedback.savedPath!)}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                >
                  <FolderOpen className="w-3 h-3" /> Show in Folder
                </button>
              </div>
            )}
          </div>
        )}

        {/* 4 Delivery Options: Print, Offline Download, Email, WhatsApp */}
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => window.print()}
            className="py-2.5 px-3 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" /> Print 80mm
          </button>
          <button
            onClick={handleDownloadOffline}
            disabled={downloading}
            className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5 text-yellow-400" />
            {downloading ? "Saving..." : "Download to PC"}
          </button>
          <button
            onClick={() => {
              setChannel(channel === "email" ? "none" : "email");
              setFeedback(null);
            }}
            className={`py-2.5 px-3 rounded-xl border font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer ${
              channel === "email"
                ? "bg-sky-500/20 border-sky-400/50 text-sky-300"
                : "bg-white/5 hover:bg-white/10 border-white/10 text-slate-200"
            }`}
          >
            <Mail className="w-3.5 h-3.5 text-sky-400" /> Email Receipt
          </button>
          <button
            onClick={() => {
              setChannel(channel === "whatsapp" ? "none" : "whatsapp");
              setFeedback(null);
            }}
            className={`py-2.5 px-3 rounded-xl border font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer ${
              channel === "whatsapp"
                ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-300"
                : "bg-white/5 hover:bg-white/10 border-white/10 text-slate-200"
            }`}
          >
            <MessageCircle className="w-3.5 h-3.5 text-emerald-400" /> WhatsApp
          </button>
        </div>

        {/* Inline Email Dispatch Input */}
        {channel === "email" && (
          <div className="p-3 rounded-2xl bg-white/5 border border-white/10 space-y-2.5">
            <input
              type="email"
              value={toEmail}
              onChange={(e) => setToEmail(e.target.value)}
              placeholder="Customer email (e.g. customer@gmail.com)"
              className="w-full px-3 py-2 rounded-xl bg-[#06080f] border border-white/10 text-xs text-white focus:outline-none focus:border-sky-400"
            />
            <button
              onClick={handleSendEmail}
              disabled={sendingEmail}
              className="w-full py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              {sendingEmail ? "Sending Email..." : "Send Receipt via Email"}
            </button>
          </div>
        )}

        {/* Inline WhatsApp Input */}
        {channel === "whatsapp" && (
          <div className="p-3 rounded-2xl bg-white/5 border border-white/10 space-y-2.5">
            <input
              type="tel"
              value={waPhone}
              onChange={(e) => setWaPhone(e.target.value)}
              placeholder="WhatsApp number with country code (optional, e.g. +26097...)"
              className="w-full px-3 py-2 rounded-xl bg-[#06080f] border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-400"
            />
            <button
              onClick={handleSendWhatsApp}
              className="w-full py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              Open WhatsApp &amp; Send Receipt
            </button>
          </div>
        )}

        <button
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 font-bold text-xs cursor-pointer"
        >
          {closeLabel}
        </button>
      </div>
    </div>
  );
}
