// frontend/src/components/TaxInvoicePreview.jsx
import { Fragment } from "react";
import logo from "@/assets/tispl-logo.jpg";

const TZ = "Asia/Kolkata";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const fmtDate = (value) => {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "2-digit" })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  return `${p.day}-${MONTHS[Number(p.month) - 1]}-${p.year}`;
};

const fmtIndian = (value) => {
  const number = Number(value) || 0;
  const [integer, decimal] = Math.abs(number).toFixed(2).split(".");
  const lastThree = integer.slice(-3);
  const leading = integer.slice(0, -3);
  const grouped = leading ? `${leading.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${lastThree}` : lastThree;
  return `${number < 0 ? "-" : ""}${grouped}.${decimal}`;
};

// Same company details as the PO / PI generators (TISPL).
const COMPANY = {
  name: "TECHNOTRENDZ INNOVATIVE SOLUTIONS PRIVATE LIMITED",
  address: "2nd Floor Plot No. 101 (HUDA),Sector 59,HSIIDC Industrial Estate,Faridabad-Haryana-121004",
  udyam: "UDYAM-HR-03-0164580",
  gstin: "06AANCT1097L1ZS",
  state: "Haryana",
  code: "06",
  email: "presales@technotrendz.co.in",
};

// Same bank account the PI generator uses.
export const DEFAULT_BANK_DETAILS =
  "HDFC BANK, LOHA MANDI SEC-59, BALLABGARH, FARIDABAD, HARYANA, 121004\nAC No. : 50200121459015, IFSC Code : HDFC0010776";

export const DEFAULT_DECLARATION =
  '"WE ARE UDYAM-HR-03-0164580 REGISTERED MSME.\nWe declare that this invoice shows the actual price of the goods described and that all particulars are true and correct."\nPayment within 45 days as per MSME act';

const taxBreakup = (inv) => {
  if (!inv.taxType || inv.taxType === "NONE" || !inv.taxRate) return [];
  if (inv.taxType === "CGST_SGST") {
    const half = Number((inv.taxAmount / 2).toFixed(2));
    return [
      { name: "CGST", rate: inv.taxRate / 2, amount: half },
      { name: "SGST", rate: inv.taxRate / 2, amount: Number((inv.taxAmount - half).toFixed(2)) },
    ];
  }
  return [{ name: "IGST", rate: inv.taxRate, amount: inv.taxAmount }];
};

const totalQty = (items = []) => {
  const total = items.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
  const units = [...new Set(items.map((it) => it.unit || "NOS"))];
  return `${total.toFixed(2)}${units.length === 1 ? ` ${units[0]}` : ""}`;
};

function PartyBlock({ label, p = {}, last = false }) {
  return (
    <div className={`px-1.5 py-1 min-h-[82px] ${last ? "" : "border-b border-black"}`}>
      <div className="text-[10px]">{label}</div>
      <div className="font-bold text-[11px]">{p.name}</div>
      {p.address && <div className="text-[10.5px]">{p.address}</div>}
      {p.gstin && <div className="text-[10.5px]">GSTIN/UIN &nbsp;&nbsp;&nbsp;&nbsp;: {p.gstin}</div>}
      {p.stateName && (
        <div className="text-[10.5px]">
          State Name &nbsp;&nbsp;: {p.stateName}
          {p.stateCode ? `, Code : ${p.stateCode}` : ""}
        </div>
      )}
    </div>
  );
}

function RefCell({ label, value, className = "" }) {
  return (
    <div className={`px-1.5 py-0.5 min-h-[34px] ${className}`}>
      <div className="text-[9px] text-black/80">{label}</div>
      <div className="text-[10.5px] font-bold break-words">{value}</div>
    </div>
  );
}

/** On-screen version of the Tax Invoice (the PDF is generated server-side). */
export default function TaxInvoicePreview({ invoice: inv, copyLabel = "TRIPLICATE FOR SUPPLIER" }) {
  const breakup = taxBreakup(inv);
  const consignee = inv.consignee?.name ? inv.consignee : inv.buyer;
  const buyer = inv.buyer?.name ? inv.buyer : inv.consignee;
  const hasIrn = Boolean(inv.irn || inv.ackNo || inv.ackDate);

  return (
    <div className="keep-white mx-auto w-[794px] max-w-full bg-white text-black p-6 font-sans">
      <div className="relative text-center mb-2">
        <div className="font-bold text-[15px] leading-tight">TAX INVOICE</div>
        <div className="text-[10px] italic">({copyLabel})</div>
        {hasIrn && <div className="absolute right-0 top-0 text-[10px] font-bold">e-Invoice</div>}
      </div>

      {hasIrn && (
        <div className="mb-2 text-[9.5px] font-bold leading-snug break-all">
          {inv.irn && <div>IRN &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;: {inv.irn}</div>}
          {inv.ackNo && <div>Ack No. &nbsp;: {inv.ackNo}</div>}
          {inv.ackDate && <div>Ack Date : {fmtDate(inv.ackDate)}</div>}
        </div>
      )}

      <div className="border border-black">
        <div className="grid grid-cols-[57.6%_42.4%] border-b-2 border-black">
          {/* left */}
          <div className="border-r border-black">
            <div className="flex gap-2 border-b border-black px-1.5 py-1 min-h-[68px]">
              <img src={logo} alt="" className="h-12 w-12 object-contain shrink-0" />
              <div className="text-[10px] leading-snug">
                <div className="font-bold">{COMPANY.name}</div>
                <div>{COMPANY.address}</div>
                <div>UDYAM : {COMPANY.udyam}</div>
                <div>GSTIN/UIN: {COMPANY.gstin}</div>
                <div>
                  State Name : {COMPANY.state}, Code : {COMPANY.code}
                </div>
                <div>E-Mail : {COMPANY.email}</div>
              </div>
            </div>
            <PartyBlock label="Consignee (Ship to)" p={consignee} />
            <PartyBlock label="Buyer (Bill to)" p={buyer} last />
          </div>

          {/* right */}
          <div className="grid grid-cols-2 auto-rows-min">
            <div className="col-span-2 grid grid-cols-[38%_32%_30%] border-b border-black">
              <RefCell label="Invoice No." value={inv.invoiceNo} className="border-r border-black" />
              <RefCell label="e-Way Bill No." value={inv.eWayBillNo} className="border-r border-black" />
              <RefCell label="Dated" value={fmtDate(inv.invoiceDate)} />
            </div>
            <RefCell label="Delivery Note" value={inv.deliveryNote} className="border-b border-r border-black" />
            <RefCell label="Mode/Terms of Payment" value={inv.modeTermsOfPayment} className="border-b border-black" />
            <RefCell label="Reference No. & Date." value={inv.referenceNoDate} className="border-b border-r border-black" />
            <RefCell label="Other References" value={inv.otherReferences} className="border-b border-black" />
            <RefCell label="Buyer's Order No." value={inv.buyersOrderNo} className="border-b border-r border-black" />
            <RefCell label="Dated" value={fmtDate(inv.buyersOrderDate)} className="border-b border-black" />
            <RefCell label="Dispatch Doc No." value={inv.dispatchDocNo} className="border-b border-r border-black" />
            <RefCell label="Delivery Note Date" value={fmtDate(inv.deliveryNoteDate)} className="border-b border-black" />
            <RefCell label="Dispatched through" value={inv.dispatchedThrough} className="border-b border-r border-black" />
            <RefCell label="Destination" value={inv.destination} className="border-b border-black" />
            <RefCell label="Bill of Lading/LR-RR No." value={inv.billOfLadingNo} className="border-b border-r border-black" />
            <RefCell label="Motor Vehicle No." value={inv.motorVehicleNo} className="border-b border-black" />
            <RefCell label="Terms of Delivery" value={<span className="whitespace-pre-line">{inv.termsOfDelivery}</span>} className="col-span-2 min-h-[80px]" />
          </div>
        </div>

        {/* items */}
        <table className="w-full border-collapse text-[10.5px]">
          <thead>
            <tr className="border-b border-black">
              <th className="w-[5%] border-r border-black font-normal text-[8px] py-0.5">Sl No.</th>
              <th className="border-r border-black font-normal">Description of Goods</th>
              <th className="w-[12%] border-r border-black font-normal">HSN/SAC</th>
              <th className="w-[12%] border-r border-black font-normal">Quantity</th>
              <th className="w-[9%] border-r border-black font-normal">Rate</th>
              <th className="w-[5%] border-r border-black font-normal">per</th>
              <th className="w-[12%] font-normal">Amount</th>
            </tr>
          </thead>
          <tbody>
            {(inv.items || []).map((it, i) => (
              <tr key={i} className="align-top">
                <td className="border-r border-black text-right pr-1">{i + 1}</td>
                <td className="border-r border-black px-1 font-bold whitespace-pre-line">{it.description}</td>
                <td className="border-r border-black px-1">{it.hsnSac}</td>
                <td className="border-r border-black px-1 font-bold">
                  {Number(it.quantity).toFixed(2)} {it.unit || "NOS"}
                </td>
                <td className="border-r border-black px-1 text-right">{fmtIndian(it.rate)}</td>
                <td className="border-r border-black px-1 text-[9px]">{it.unit || "NOS"}</td>
                <td className="px-1 text-right font-bold">{fmtIndian(it.amount)}</td>
              </tr>
            ))}
            {breakup.length > 0 && (
              <>
                <tr>
                  <td className="border-r border-black" colSpan={6} />
                  <td className="px-1 text-right border-t border-black">{fmtIndian(inv.subTotal)}</td>
                </tr>
                {breakup.map((t) => (
                  <tr key={t.name}>
                    <td className="border-r border-black px-1 text-right font-bold italic" colSpan={4}>
                      {t.name} OUTPUT
                    </td>
                    <td className="border-r border-black px-1 text-right italic">{t.rate}</td>
                    <td className="border-r border-black px-1 italic">%</td>
                    <td className="px-1 text-right font-bold">{fmtIndian(t.amount)}</td>
                  </tr>
                ))}
              </>
            )}
            {/* spacer so the column rules run down like the printed form */}
            <tr style={{ height: 120 }}>
              {[0, 1, 2, 3, 4, 5].map((k) => (
                <td key={k} className="border-r border-black" />
              ))}
              <td />
            </tr>
          </tbody>
          <tfoot>
            <tr className="border-t border-black">
              <td className="border-r border-black" />
              <td className="border-r border-black px-1 text-right">Total</td>
              <td className="border-r border-black" />
              <td className="border-r border-black px-1 font-bold">{totalQty(inv.items)}</td>
              <td className="border-r border-black" />
              <td className="border-r border-black" />
              <td className="px-1 text-right font-bold text-[12px]">₹ {fmtIndian(inv.totalAmount)}</td>
            </tr>
          </tfoot>
        </table>

        <div className="border-t border-black px-1.5 py-1">
          <div className="flex justify-between text-[9px]">
            <span>Amount Chargeable (in words)</span>
            <span className="italic">E. &amp; O.E</span>
          </div>
          <div className="font-bold text-[11.5px]">{inv.amountInWords}</div>
        </div>

        {breakup.length > 0 && (
          <>
            <div className="border-t border-black flex justify-end">
              <table className="border-collapse text-[9.5px] text-right">
                <thead>
                  <tr>
                    <th rowSpan={2} className="border border-black font-normal px-2" />
                    <th rowSpan={2} className="border border-black font-normal px-2">
                      Taxable Value
                    </th>
                    {breakup.map((t) => (
                      <th key={t.name} colSpan={2} className="border border-black font-normal text-center">
                        {t.name}
                      </th>
                    ))}
                    <th rowSpan={2} className="border border-black font-normal px-2">
                      Total Tax Amount
                    </th>
                  </tr>
                  <tr>
                    {breakup.map((t) => (
                      <Fragment key={t.name}>
                        <th className="border border-black font-normal px-1">Rate</th>
                        <th className="border border-black font-normal px-1">Amount</th>
                      </Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border border-black" />
                    <td className="border border-black px-2">{fmtIndian(inv.subTotal)}</td>
                    {breakup.map((t) => (
                      <Fragment key={t.name}>
                        <td className="border border-black px-1">{t.rate}%</td>
                        <td className="border border-black px-1">{fmtIndian(t.amount)}</td>
                      </Fragment>
                    ))}
                    <td className="border border-black px-2">{fmtIndian(inv.taxAmount)}</td>
                  </tr>
                  <tr className="font-bold">
                    <td className="border border-black px-2">Total:</td>
                    <td className="border border-black px-2">{fmtIndian(inv.subTotal)}</td>
                    {breakup.map((t) => (
                      <Fragment key={t.name}>
                        <td className="border border-black" />
                        <td className="border border-black px-1">{fmtIndian(t.amount)}</td>
                      </Fragment>
                    ))}
                    <td className="border border-black px-2">{fmtIndian(inv.taxAmount)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="border-t border-black px-1.5 py-1.5 text-[10px]">
              Tax Amount (in words) : <span className="font-bold text-[11px]">&nbsp;{inv.taxAmountInWords}</span>
            </div>
          </>
        )}

        {/* declaration | bank details + signature */}
        <div className="grid grid-cols-2 border-t border-black min-h-[110px]">
          <div className="border-r border-black px-1.5 py-1 flex flex-col justify-end text-[10px]">
            <div className="text-[9.5px]">Declaration</div>
            <div className="font-bold whitespace-pre-line">{inv.declaration || DEFAULT_DECLARATION}</div>
          </div>
          <div className="flex flex-col text-[10px]">
            <div className="px-1.5 py-1 leading-snug flex-1">
              <div>Company's Bank Details</div>
              <div className="whitespace-pre-line font-bold">{inv.bankDetails || DEFAULT_BANK_DETAILS}</div>
            </div>
            <div className="border-t border-black px-1.5 py-1 h-[52px] flex flex-col justify-between">
              <div className="font-bold text-right">for {COMPANY.name}</div>
              <div className="text-right">Authorised Signatory</div>
            </div>
          </div>
        </div>
      </div>
      <div className="text-center text-[10px] mt-2">This is a Computer Generated Invoice</div>
    </div>
  );
}