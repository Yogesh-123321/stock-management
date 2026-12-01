// backend/src/utils/generateTaxInvoicePdf.js
import PDFDocument from "pdfkit";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { formatIndianNumber } from "./numberToWordsIndian.js";
import { fmtShortDate, taxBreakup, totalQuantityLabel } from "./generateChallanPdf.js";
import { PO_COMPANY } from "./generatePoPdf.js";

// Same company block as the PO generator (TISPL) — one source of truth.
const COMPANY = {
  name: PO_COMPANY.name,
  address: PO_COMPANY.address,
  gstin: PO_COMPANY.gstin,
  stateName: PO_COMPANY.stateName,
  stateCode: PO_COMPANY.stateCode,
  email: PO_COMPANY.email,
};
export const COMPANY_STATE_CODE = COMPANY.stateCode;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_PATH = path.join(__dirname, "..", "assets", "tispl-logo.jpeg");

// Same MSME registration and payment line the PI prints.
const UDYAM_NO = "UDYAM-HR-03-0164580";
const MSME_NOTE = "Payment within 45 days as per MSME act";

// Same bank account the PI generator prints.
export const DEFAULT_BANK_DETAILS =
  "HDFC BANK, LOHA MANDI SEC-59, BALLABGARH, FARIDABAD, HARYANA, 121004\nAC No. : 50200121459015, IFSC Code : HDFC0010776";

export const DEFAULT_DECLARATION =
  `"WE ARE ${UDYAM_NO} REGISTERED MSME.\n` +
  `We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct."\n` +
  MSME_NOTE;

/** The three statutory copies printed in the header of a tax invoice. */
export const COPY_LABELS = [
  { key: "original", label: "ORIGINAL FOR BUYER" },
  { key: "duplicate", label: "DUPLICATE FOR TRANSPORTER" },
  { key: "triplicate", label: "TRIPLICATE FOR SUPPLIER" },
];

const fmt = (n) => formatIndianNumber(n);

// Helvetica (a built-in PDF font) has no rupee sign, so it is drawn as a vector.
const drawRupee = (doc, x, y, size) => {
  const w = size * 0.55;
  const h = size * 0.72;
  doc.save().lineWidth(size * 0.11).lineCap("butt").lineJoin("miter").strokeColor("#000");
  doc.moveTo(x, y).lineTo(x + w, y).stroke();
  doc.moveTo(x, y + h * 0.22).lineTo(x + w, y + h * 0.22).stroke();
  doc
    .moveTo(x + w * 0.12, y)
    .lineTo(x + w * 0.5, y)
    .bezierCurveTo(x + w * 0.98, y, x + w * 0.98, y + h * 0.48, x + w * 0.5, y + h * 0.48)
    .lineTo(x + w * 0.12, y + h * 0.48)
    .lineTo(x + w * 0.72, y + h)
    .stroke();
  doc.restore();
  return w;
};

/**
 * Renders a GST Tax Invoice as an A4 PDF laid out like the TISPL tax invoice
 * (e-invoice header, consignee / buyer blocks, reference grid, item table,
 * tax summary, bank details, declaration and signature).
 *
 * options.copies — list of copy labels to print (one full set of pages per
 * label), e.g. ["TRIPLICATE FOR SUPPLIER"]. Defaults to the supplier copy.
 * Returns Promise<Buffer>.
 */
export function generateTaxInvoicePdf(inv, options = {}) {
  const copies = options.copies?.length ? options.copies : [COPY_LABELS[2].label];

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const X = 30;
    const W = 535;
    const xEnd = X + W;
    const hasIrn = Boolean(inv.irn || inv.ackNo || inv.ackDate);
    const Y0 = hasIrn ? 84 : 52;
    const YB = 800;

    // ---- vertical bands --------------------------------------------------
    const H_TOP = 232;
    const H_THEAD = 16;
    const H_TOTAL = 18;
    const H_WORDS = 28;
    const H_TAXTBL = 38;
    const H_TAXWORDS = 26;
    const H_BOTTOM = 96;
    const H_BODY = YB - Y0 - H_TOP - H_THEAD - H_TOTAL - H_WORDS - H_TAXTBL - H_TAXWORDS - H_BOTTOM;

    // ---- item table columns ----------------------------------------------
    const colW = { sl: 26, desc: 244, hsn: 62, qty: 62, rate: 50, per: 28, amount: 63 };
    const xSl = X;
    const xDesc = xSl + colW.sl;
    const xHsn = xDesc + colW.desc;
    const xQty = xHsn + colW.hsn;
    const xRate = xQty + colW.qty;
    const xPer = xRate + colW.rate;
    const xAmount = xPer + colW.per;

    const leftW = 308;
    const midX = X + leftW;
    const rightW = xEnd - midX;
    const splitX = midX + rightW / 2;

    const line = (x1, y1, x2, y2, w = 0.8) => doc.lineWidth(w).moveTo(x1, y1).lineTo(x2, y2).stroke("#000");
    const rect = (x, y, w, h) => doc.lineWidth(0.8).rect(x, y, w, h).stroke("#000");
    const fontFor = (bold, italic) =>
      bold && italic ? "Helvetica-BoldOblique" : bold ? "Helvetica-Bold" : italic ? "Helvetica-Oblique" : "Helvetica";
    const put = (txt, x, y, w, o = {}) => {
      const { size = 8, bold = true, italic = false, align = "left", pad = 3, height, lineGap = 0 } = o;
      doc
        .font(fontFor(bold, italic))
        .fontSize(size)
        .fillColor("#000")
        .text(String(txt ?? ""), x + pad, y + pad, {
          width: w - pad * 2,
          align,
          lineGap,
          ...(height ? { height, ellipsis: true } : {}),
        });
    };
    const heightOf = (txt, w, size, bold = true) => {
      doc.font(fontFor(bold, false)).fontSize(size);
      return doc.heightOfString(String(txt ?? ""), { width: w });
    };
    const fitSize = (txt, w, max = 8.5, min = 5) => {
      let size = max;
      while (size > min) {
        doc.font("Helvetica-Bold").fontSize(size);
        if (doc.widthOfString(String(txt || "")) <= w - 4) break;
        size -= 0.25;
      }
      return size;
    };

    // ---- tax / totals preparation ----------------------------------------
    const breakup = taxBreakup(inv);
    const showTax = breakup.length > 0;
    const subTotal = Number(inv.subTotal) || 0;

    // ---- split the items across pages ---------------------------------------
    const rows = (inv.items || []).map((it, i) => ({
      it,
      i,
      h: Math.max(12, heightOf(it.description || "", colW.desc - 8, 8) + 3),
    }));
    const reserve = showTax ? (breakup.length + 2) * 13 + 6 : 0;
    const avail = H_BODY - 6 - reserve;
    const pages = [];
    let cur = [];
    let used = 0;
    rows.forEach((r) => {
      if (used + r.h > avail && cur.length) {
        pages.push(cur);
        cur = [];
        used = 0;
      }
      cur.push(r);
      used += r.h;
    });
    pages.push(cur);

    const partyBlock = (label, p = {}, y) => {
      put(label, X, y, leftW, { size: 7.5, bold: false });
      let ty = y + 13;
      put(p.name || "", X, ty - 3, leftW, { size: 8.5 });
      ty += heightOf(p.name || "", leftW - 6, 8.5) + 1;
      if (p.address) {
        put(p.address, X, ty - 3, leftW, { size: 8, bold: false });
        ty += heightOf(p.address, leftW - 6, 8, false) + 1;
      }
      if (p.gstin) {
        put(`GSTIN/UIN      : ${p.gstin}`, X, ty - 3, leftW, { size: 8, bold: false });
        ty += 10;
      }
      if (p.stateName) {
        put(`State Name     : ${p.stateName}${p.stateCode ? `, Code : ${p.stateCode}` : ""}`, X, ty - 3, leftW, {
          size: 8,
          bold: false,
        });
      }
    };

    const consignee = inv.consignee?.name ? inv.consignee : inv.buyer;
    const buyer = inv.buyer?.name ? inv.buyer : inv.consignee;

    const drawPage = (copyLabel, pageRows, isLast, pageNo) => {
      // ---- title strip (outside the box) ----
      put("TAX INVOICE", X, 14, W, { size: 12, align: "center", pad: 0 });
      put(`(${copyLabel})`, X, 30, W, { size: 8, bold: false, italic: true, align: "center", pad: 0 });
      if (hasIrn) {
        put("e-Invoice", X, 16, W, { size: 8, align: "right", pad: 0 });
        let iy0 = 42;
        if (inv.irn) {
          put(`IRN        : ${inv.irn}`, X, iy0, 420, { size: 7, pad: 0 });
          iy0 += 11;
        }
        if (inv.ackNo) {
          put(`Ack No.   : ${inv.ackNo}`, X, iy0, 420, { size: 7, pad: 0 });
          iy0 += 11;
        }
        if (inv.ackDate) put(`Ack Date : ${fmtShortDate(inv.ackDate)}`, X, iy0, 420, { size: 7, pad: 0 });
      }

      rect(X, Y0, W, YB - Y0);

      // ===== Top section =====
      const H_CO = 68;
      const H_CONS = 82;
      line(midX, Y0, midX, Y0 + H_TOP);
      line(X, Y0 + H_CO, midX, Y0 + H_CO);
      line(X, Y0 + H_CO + H_CONS, midX, Y0 + H_CO + H_CONS);

      // company block
      if (fs.existsSync(LOGO_PATH)) doc.image(LOGO_PATH, X + 6, Y0 + 8, { fit: [48, 46] });
      const cx = X + 58;
      const cw = midX - cx;
      put(COMPANY.name, cx, Y0 + 1, cw, { size: 7.5 });
      put(COMPANY.address, cx, Y0 + 11, cw, { size: 7, bold: false });
      put(`UDYAM : ${UDYAM_NO}`, cx, Y0 + 28, cw, { size: 7, bold: false });
      put(`GSTIN/UIN: ${COMPANY.gstin}`, cx, Y0 + 37, cw, { size: 8, bold: false });
      put(`State Name :  ${COMPANY.stateName}, Code : ${COMPANY.stateCode}`, cx, Y0 + 46, cw, { size: 8, bold: false });
      put(`E-Mail : ${COMPANY.email}`, cx, Y0 + 55, cw, { size: 8, bold: false });

      partyBlock("Consignee (Ship to)", consignee, Y0 + H_CO);
      partyBlock("Buyer (Bill to)", buyer, Y0 + H_CO + H_CONS);

      // right-hand reference grid: row 1 has three cells, rows 2-7 two cells,
      // then a full-width "Terms of Delivery" box — like the printed invoice.
      const ROW_H = 20.5;
      const c1 = 80;
      const c2 = 75;
      const gridRows = [
        [
          ["Invoice No.", inv.invoiceNo, midX, c1],
          ["e-Way Bill No.", inv.eWayBillNo, midX + c1, c2],
          ["Dated", fmtShortDate(inv.invoiceDate), midX + c1 + c2, rightW - c1 - c2],
        ],
        [
          ["Delivery Note", inv.deliveryNote, midX, rightW / 2],
          ["Mode/Terms of Payment", inv.modeTermsOfPayment, splitX, rightW / 2],
        ],
        [
          ["Reference No. & Date.", inv.referenceNoDate, midX, rightW / 2],
          ["Other References", inv.otherReferences, splitX, rightW / 2],
        ],
        [
          ["Buyer's Order No.", inv.buyersOrderNo, midX, rightW / 2],
          ["Dated", fmtShortDate(inv.buyersOrderDate), splitX, rightW / 2],
        ],
        [
          ["Dispatch Doc No.", inv.dispatchDocNo, midX, rightW / 2],
          ["Delivery Note Date", fmtShortDate(inv.deliveryNoteDate), splitX, rightW / 2],
        ],
        [
          ["Dispatched through", inv.dispatchedThrough, midX, rightW / 2],
          ["Destination", inv.destination, splitX, rightW / 2],
        ],
        [
          ["Bill of Lading/LR-RR No.", inv.billOfLadingNo, midX, rightW / 2],
          ["Motor Vehicle No.", inv.motorVehicleNo, splitX, rightW / 2],
        ],
      ];
      let ry = Y0;
      gridRows.forEach((cells) => {
        cells.forEach(([label, value, cx0, cw0], k) => {
          if (k > 0) line(cx0, ry, cx0, ry + ROW_H);
          put(label, cx0, ry, cw0, { size: 6.5, bold: false, pad: 2 });
          if (value) {
            put(value, cx0, ry + 9.5, cw0, { size: fitSize(value, cw0 - 4, 8, 5), pad: 2, height: 10 });
          }
        });
        ry += ROW_H;
        line(midX, ry, xEnd, ry);
      });
      const termsH = Y0 + H_TOP - ry;
      put("Terms of Delivery", midX, ry, rightW, { size: 6.5, bold: false, pad: 2 });
      if (inv.termsOfDelivery) {
        put(inv.termsOfDelivery, midX, ry + 9.5, rightW, { size: 8, pad: 2, height: termsH - 12 });
      }
      line(X, Y0 + H_TOP, xEnd, Y0 + H_TOP, 1.4);

      // ===== Item table header =====
      let y = Y0 + H_TOP;
      rect(X, y, W, H_THEAD);
      [xDesc, xHsn, xQty, xRate, xPer, xAmount].forEach((x) => line(x, y, x, y + H_THEAD));
      put("Sl No.", xSl, y + 1, colW.sl, { size: 5.5, bold: false, align: "center", pad: 1 });
      put("Description of Goods", xDesc, y + 3, colW.desc, { size: 7.5, bold: false, align: "center" });
      put("HSN/SAC", xHsn, y + 3, colW.hsn, { size: 7.5, bold: false, align: "center" });
      put("Quantity", xQty, y + 3, colW.qty, { size: 7.5, bold: false, align: "center" });
      put("Rate", xRate, y + 3, colW.rate, { size: 7.5, bold: false, align: "center" });
      put("per", xPer, y + 3, colW.per, { size: 7.5, bold: false, align: "center" });
      put("Amount", xAmount, y + 3, colW.amount, { size: 7.5, bold: false, align: "center" });
      y += H_THEAD;

      // ===== Body =====
      const bodyTop = y;
      [xDesc, xHsn, xQty, xRate, xPer, xAmount].forEach((x) => line(x, bodyTop, x, bodyTop + H_BODY + H_TOTAL));

      let iy = bodyTop + 3;
      pageRows.forEach(({ it, i, h }) => {
        put(String(i + 1), xSl, iy, colW.sl, { size: 8, bold: false, align: "right", pad: 2 });
        put(it.description || "", xDesc, iy, colW.desc, { size: 8 });
        put(it.hsnSac || "", xHsn, iy, colW.hsn, { size: 7.5, bold: false });
        put(`${Number(it.quantity).toFixed(2)} ${it.unit || "NOS"}`, xQty, iy, colW.qty, { size: 8 });
        put(fmt(it.rate), xRate, iy, colW.rate, { size: 7.5, bold: false, align: "right" });
        put(it.unit || "NOS", xPer, iy, colW.per, { size: 7, bold: false });
        put(fmt(it.amount), xAmount, iy, colW.amount, { size: 8, align: "right" });
        iy += h;
      });

      if (isLast && showTax) {
        iy += 3;
        line(xAmount, iy, xEnd, iy);
        put(fmt(subTotal), xAmount, iy + 1, colW.amount, { size: 8, bold: false, align: "right" });
        iy += 14;
        breakup.forEach((t) => {
          put(`${t.name} OUTPUT`, xDesc, iy, colW.desc, { size: 8.5, italic: true, align: "right" });
          put(String(t.rate), xRate, iy, colW.rate, { size: 8, bold: false, italic: true, align: "right" });
          put("%", xPer, iy, colW.per, { size: 8, bold: false, italic: true });
          put(fmt(t.amount), xAmount, iy, colW.amount, { size: 8, align: "right" });
          iy += 13;
        });
      }
      if (!isLast) {
        put("Continued on next page…", xDesc, bodyTop + H_BODY - 14, colW.desc, {
          size: 7.5,
          bold: false,
          italic: true,
          align: "right",
        });
      }

      // ===== Total row =====
      y = bodyTop + H_BODY;
      rect(X, y, W, H_TOTAL);
      if (isLast) {
        put("Total", xDesc, y + 4, colW.desc, { size: 8, bold: false, align: "right" });
        put(totalQuantityLabel(inv.items), xQty, y + 4, colW.qty, { size: 8 });
        const totalTxt = fmt(inv.totalAmount);
        let tSize = 10;
        doc.font("Helvetica-Bold").fontSize(tSize);
        while (tSize > 6 && doc.widthOfString(totalTxt) + tSize * 0.55 + 4 > colW.amount - 7) {
          tSize -= 0.5;
          doc.fontSize(tSize);
        }
        const tW = doc.widthOfString(totalTxt);
        const tx = xEnd - 4 - tW;
        doc.fillColor("#000").text(totalTxt, tx, y + 4.5, { lineBreak: false });
        drawRupee(doc, tx - tSize * 0.55 - 3, y + 5.5, tSize);
      }
      y += H_TOTAL;

      // ===== Amount in words =====
      rect(X, y, W, H_WORDS);
      if (isLast) {
        put("Amount Chargeable (in words)", X, y, W, { size: 7, bold: false });
        put("E. & O.E", X, y, W, { size: 7, bold: false, italic: true, align: "right" });
        put(inv.amountInWords || "", X, y + 11, W, { size: 8.5 });
      }
      y += H_WORDS;

      // ===== Tax summary =====
      rect(X, y, W, H_TAXTBL);
      if (isLast && showTax) {
        const cTaxable = 50;
        const cRate = 32;
        const cAmt = 52;
        const cTotal = 54;
        const Wt = cTaxable + breakup.length * (cRate + cAmt) + cTotal;
        const xt = xEnd - Wt;
        const rH = H_TAXTBL / 4;
        const xGroups = xt + cTaxable;
        const xTotal = xGroups + breakup.length * (cRate + cAmt);

        line(xGroups, y + rH, xTotal, y + rH);
        line(X, y + 2 * rH, xEnd, y + 2 * rH);
        line(X, y + 3 * rH, xEnd, y + 3 * rH);
        line(xt, y, xt, y + H_TAXTBL);
        line(xGroups, y, xGroups, y + H_TAXTBL);
        line(xTotal, y, xTotal, y + H_TAXTBL);
        breakup.forEach((_, k) => {
          const gx = xGroups + k * (cRate + cAmt);
          if (k > 0) line(gx, y, gx, y + H_TAXTBL);
          line(gx + cRate, y + rH, gx + cRate, y + H_TAXTBL);
        });

        const small = { size: 7, bold: false, align: "center", pad: 1 };
        put("Taxable", xt, y + 1, cTaxable, small);
        put("Value", xt, y + 1 + rH, cTaxable, small);
        put("Total", xTotal, y + 1, cTotal, small);
        put("Tax Amount", xTotal, y + 1 + rH, cTotal, small);

        const vSize = 7.5;
        const vy = y + 2 * rH + 1;
        const ty = y + 3 * rH + 1;
        breakup.forEach((t, k) => {
          const gx = xGroups + k * (cRate + cAmt);
          put(t.name, gx, y + 1, cRate + cAmt, small);
          put("Rate", gx, y + rH + 1, cRate, small);
          put("Amount", gx + cRate, y + rH + 1, cAmt, small);
          put(`${t.rate}%`, gx, vy, cRate, { size: vSize, bold: false, align: "right", pad: 2 });
          put(fmt(t.amount), gx + cRate, vy, cAmt, { size: vSize, bold: false, align: "right", pad: 2 });
          put(fmt(t.amount), gx + cRate, ty, cAmt, { size: vSize, align: "right", pad: 2 });
        });
        put(fmt(subTotal), xt, vy, cTaxable, { size: vSize, bold: false, align: "right", pad: 2 });
        put(fmt(inv.taxAmount), xTotal, vy, cTotal, { size: vSize, bold: false, align: "right", pad: 2 });
        put("Total:", X, ty, xt - X - 2, { size: vSize, align: "right", pad: 2 });
        put(fmt(subTotal), xt, ty, cTaxable, { size: vSize, align: "right", pad: 2 });
        put(fmt(inv.taxAmount), xTotal, ty, cTotal, { size: vSize, align: "right", pad: 2 });
      }
      y += H_TAXTBL;

      // ===== Tax amount in words =====
      rect(X, y, W, H_TAXWORDS);
      if (isLast && showTax) {
        doc.font("Helvetica").fontSize(7.5).fillColor("#000");
        doc.text("Tax Amount (in words) :  ", X + 3, y + 8, { continued: true, width: W - 6 });
        doc.font("Helvetica-Bold").fontSize(8.5).text(inv.taxAmountInWords || "");
      }
      y += H_TAXWORDS;

      // ===== Declaration | bank details + signature =====
      rect(X, y, W, H_BOTTOM);
      const sx = X + 259;
      line(sx, y, sx, y + H_BOTTOM);
      if (isLast) {
        put("Declaration", X, y + H_BOTTOM - 52, 259, { size: 7.5, bold: false });
        put(inv.declaration || DEFAULT_DECLARATION, X, y + H_BOTTOM - 41, 259, { size: 7.5, lineGap: 1 });

        put("Company's Bank Details", sx, y, xEnd - sx, { size: 7.5, bold: false });
        put(inv.bankDetails || DEFAULT_BANK_DETAILS, sx, y + 12, xEnd - sx, { size: 7.5, lineGap: 1.5 });
        line(sx, y + 52, xEnd, y + 52);
        put(`for ${COMPANY.name}`, sx, y + 56, xEnd - sx, { size: 7.5, align: "right" });
        put("Authorised Signatory", sx, y + H_BOTTOM - 14, xEnd - sx, { size: 7.5, bold: false, align: "right" });
      }

      // footer
      put("This is a Computer Generated Invoice", X, YB + 8, W, { size: 7.5, bold: false, align: "center", pad: 0 });
      if (pages.length > 1) {
        put(`Page ${pageNo} of ${pages.length}`, X, YB + 8, W, { size: 7, bold: false, align: "right", pad: 0 });
      }
    };

    let first = true;
    copies.forEach((label) => {
      pages.forEach((pageRows, idx) => {
        if (!first) doc.addPage();
        first = false;
        drawPage(label, pageRows, idx === pages.length - 1, idx + 1);
      });
    });

    doc.end();
  });
}