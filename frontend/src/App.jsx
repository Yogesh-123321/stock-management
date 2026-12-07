import { Routes, Route, Navigate } from "react-router-dom";
import Layout from "@/components/Layout";
import Dashboard from "@/pages/Dashboard";
import ReceiveMaterial from "@/pages/ReceiveMaterial";
import Vendors from "@/pages/Vendors";
import Buyers from "@/pages/Buyers";
import Parts from "@/pages/Parts";
import PartCategories from "@/pages/PartCategories";
import Templates from "@/pages/Templates";
import IssueKit from "@/pages/IssueKit";
import IssueSamples from "@/pages/IssueSamples";
import MyIssuedStock from "@/pages/MyIssuedStock";
import Documents from "@/pages/Documents";
import PiGenerator from "@/pages/PiGenerator";
import ChallanGenerator from "@/pages/ChallanGenerator";
import TaxInvoiceGenerator from "@/pages/TaxInvoiceGenerator";
import PoGenerator from "@/pages/PoGenerator";
import Login from "@/pages/Login";
import Users from "@/pages/Users";
import Approvals from "@/pages/Approvals";
import Payments from "@/pages/Payments";
import { AuthProvider, RequireAuth, RequirePermission } from "@/lib/auth";
import ActivityLog from "@/pages/ActivityLog";
import UserInsights from "@/pages/UserInsights";
const guard = (permission, element) => (
  <RequirePermission permission={permission}>{element}</RequirePermission>
);
const guardAny = (anyOf, element) => (
  <RequirePermission anyOf={anyOf}>{element}</RequirePermission>
);

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<Login />} />

        <Route
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route path="/" element={<Dashboard />} />
          <Route path="/receive" element={guard("receive.manage", <ReceiveMaterial />)} />
          <Route path="/vendors" element={guard("vendor.create", <Vendors />)} />
          <Route path="/buyers" element={guard("buyer.create", <Buyers />)} />
          <Route path="/parts" element={<Parts />} />
          <Route path="/part-categories" element={guard("part.approve", <PartCategories />)} />
          {/* Kit + IQC templates now share one Templates page (tabs) — the tabs check their own rights. */}
          <Route path="/templates" element={<Templates />} />
          <Route path="/iqc-templates" element={<Navigate to="/templates?tab=iqc" replace />} />
          {/* IQC stock now lives inside Parts master (MISC stock column) — keep old links working. */}
          <Route path="/iqc-stock" element={<Navigate to="/parts" replace />} />
          <Route path="/kits" element={<Navigate to="/templates?tab=kit" replace />} />
          <Route path="/issue-kit" element={guardAny(["kit.issue", "kit.save"], <IssueKit />)} />
          <Route path="/issue-samples" element={guard("sample.issue", <IssueSamples />)} />
          <Route path="/my-issued-stock" element={<MyIssuedStock />} />
          <Route path="/documents" element={guard("documents.view", <Documents />)} />
          <Route path="/purchase-orders" element={<Navigate to="/documents" replace />} />
          <Route path="/pi-generator" element={guard("pi.create", <PiGenerator />)} />
          <Route path="/challan-generator" element={guard("challan.create", <ChallanGenerator />)} />
          <Route path="/tax-invoice-generator" element={guard("taxinvoice.create", <TaxInvoiceGenerator />)} />
          <Route path="/po-generator" element={guard("po.create", <PoGenerator />)} />
          <Route path="/approvals" element={<Approvals />} />
          <Route path="/payments" element={<Payments />} />
          <Route path="/users" element={guard("users.manage", <Users />)} />
          <Route path="/user-insights" element={guard("users.manage", <UserInsights />)} />
          <Route path="/user-insights/:id" element={guard("users.manage", <UserInsights />)} />
        <Route path="/activity-log" element={guard("logs.view", <ActivityLog />)} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}