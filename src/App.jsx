import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Home from './pages/Home';
import Login from './pages/Login';
import ResetPassword from './pages/ResetPassword';
import SignUp from './pages/SignUp';
import Products from './pages/Product';
import FarmerProfile from './pages/FarmerProfile';
import Transparency from './pages/Transparency';
import NotFound from './pages/NotFound';
import ProtectedRoute from './components/ProtectedRoute';
import { AuthProvider } from './context/AuthContext';

// Heavy signed in pages load on demand so the public first load (often a
// farmer on a slow phone) does not carry both dashboards and admin code.
const FarmerDashboard = lazy(() => import('./pages/FarmerDashboard'));
const BuyerDashboard = lazy(() => import('./pages/BuyerDashboard'));
const SpentAnalysis = lazy(() => import('./pages/SpentAnalysis'));
const ConfirmedOrders = lazy(() => import('./pages/ConfirmedOrders'));
const PendingOrders = lazy(() => import('./pages/PendingOrders'));
const UserProfile = lazy(() => import('./pages/UserProfile'));
const Requirements = lazy(() => import('./pages/Requirements'));
const NegotiationThread = lazy(() => import('./pages/NegotiationThread'));
const GroupBuys = lazy(() => import('./pages/GroupBuys'));
const GroupBuyDetail = lazy(() => import('./pages/GroupBuyDetail'));
const Transporters = lazy(() => import('./pages/Transporters'));
const ShipmentTracking = lazy(() => import('./pages/ShipmentTracking'));
const Disputes = lazy(() => import('./pages/Disputes'));
const DisputeDetail = lazy(() => import('./pages/DisputeDetail'));
const Assistant = lazy(() => import('./pages/Assistant'));
const Notifications = lazy(() => import('./pages/Notifications'));
const VerificationQueue = lazy(() => import('./pages/admin/VerificationQueue'));
const AdminDashboard = lazy(() => import('./pages/admin/Dashboard'));
const AdminMetrics = lazy(() => import('./pages/admin/Metrics'));
const CostParams = lazy(() => import('./pages/admin/CostParams'));
const Moderation = lazy(() => import('./pages/admin/Moderation'));
const Reconciliation = lazy(() => import('./pages/admin/Reconciliation'));
const Checkout = lazy(() => import('./pages/Checkout'));
const EscrowTest = lazy(() => import('./pages/EscrowTest'));

const PageFallback = () => (
  <div className="min-h-screen flex items-center justify-center bg-cream" role="status" aria-label="Loading page">
    <div className="w-12 h-12 border-4 border-green-mid border-t-transparent rounded-full animate-spin"></div>
  </div>
);

const authed = (element) => <ProtectedRoute>{element}</ProtectedRoute>;
const adminOnly = (element) => <ProtectedRoute role="admin">{element}</ProtectedRoute>;

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <div className="App">
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/login" element={<Login />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/signup" element={<SignUp />} />
              <Route path="/products" element={<Products />} />
              <Route path="/farmers/:id" element={<FarmerProfile />} />
              <Route path="/transparency" element={<Transparency />} />
              <Route path="/requirements" element={authed(<Requirements />)} />
              <Route path="/negotiations/:id" element={authed(<NegotiationThread />)} />
              <Route path="/group-buys" element={authed(<GroupBuys />)} />
              <Route path="/group-buys/:id" element={authed(<GroupBuyDetail />)} />
              <Route path="/transporters" element={authed(<Transporters />)} />
              <Route path="/shipments/:id/track" element={authed(<ShipmentTracking />)} />
              <Route path="/disputes" element={authed(<Disputes />)} />
              <Route path="/disputes/:id" element={authed(<DisputeDetail />)} />
              <Route path="/assistant" element={authed(<Assistant />)} />
              <Route path="/notifications" element={authed(<Notifications />)} />
              <Route path="/farmer-dashboard" element={authed(<FarmerDashboard />)} />
              <Route path="/buyer-dashboard" element={authed(<BuyerDashboard />)} />
              <Route path="/spent-analysis" element={authed(<SpentAnalysis />)} />
              <Route path="/confirmed-orders" element={authed(<ConfirmedOrders />)} />
              <Route path="/pending-orders" element={authed(<PendingOrders />)} />
              <Route path="/user-profile" element={authed(<UserProfile />)} />
              <Route path="/admin/verifications" element={adminOnly(<VerificationQueue />)} />
              <Route path="/admin" element={adminOnly(<AdminDashboard />)} />
              <Route path="/admin/metrics" element={adminOnly(<AdminMetrics />)} />
              <Route path="/admin/cost-params" element={adminOnly(<CostParams />)} />
              <Route path="/admin/moderation" element={adminOnly(<Moderation />)} />
              <Route path="/admin/reconciliation" element={adminOnly(<Reconciliation />)} />
              <Route path="/checkout" element={authed(<Checkout />)} />
              <Route path="/escrow-test" element={<EscrowTest />} />
              <Route path="/dashboard" element={authed(<FarmerDashboard />)} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </div>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
