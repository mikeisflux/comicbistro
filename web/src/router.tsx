import { createBrowserRouter, Navigate, useLocation } from 'react-router-dom';
import { BistroLayout } from './components/BistroLayout';
import { AdminLayout } from './components/AdminLayout';
import { NotFound } from './pages/NotFound';

import { Login } from './pages/Login';
import { Register } from './pages/Register';
import { ForgotPassword } from './pages/ForgotPassword';
import { ResetPassword } from './pages/ResetPassword';
import { AccountLayout, AccountProfile, AccountPassword } from './pages/Account';
import { AccountSetup } from './pages/AccountSetup';
import { OrderConfirmation } from './pages/OrderConfirmation';
import { About, Contact } from './pages/StaticPages';
import { Press, PressRelease } from './pages/Press';
import { FilePrep } from './pages/FilePrep';
import { FileCheck } from './pages/FileCheck';
import { CrashScreen } from './components/CrashScreen';
import { AdminSentinel } from './pages/admin/Sentinel';
import { AdminAccounting } from './pages/admin/Accounting';
import { AdminManagers } from './pages/admin/Managers';
import { AdminCrm } from './pages/admin/Crm';
import { MyCommission } from './pages/admin/MyCommission';
import { Copyright, Privacy, Returns, Terms } from './pages/Legal';
import { Specs } from './pages/Specs';

import { PrintOnDemand } from './pages/pod/PrintOnDemand';
import { PodCatalog } from './pages/pod/PodCatalog';
import { PodTitle } from './pages/pod/PodTitle';
import { PodApply } from './pages/pod/PodApply';
import { RequestInfo } from './pages/pod/RequestInfo';
import { PublisherHandbook } from './pages/pod/PublisherHandbook';
import { PodPosGuide } from './pages/pod/PodPosGuide';
import { PodPublisherPage } from './pages/pod/PodPublisherPage';
import { Directory } from './pages/pod/Directory';
import { PublisherLayout, PublisherDashboard, PublisherListings, PublisherListingEdit, PublisherPurchaseOrders, PublisherStatements } from './pages/pod/PublisherPortal';
import { PublisherFiles, PublisherProfile, PublisherBarcodes, PublisherPrintOrders, PublisherResources } from './pages/pod/PublisherPortalMore';
import { RetailerLayout, RetailerDashboard, RetailerOrders } from './pages/pod/RetailerPortal';
import { RetailerCatalog } from './pages/pod/RetailerCatalog';
import { RetailerProfile, RetailerDownloads, RetailerReturns, RetailerShipments } from './pages/pod/RetailerPortalMore';
import { RetailerIntegrations } from './pages/pod/RetailerIntegrations';

import { AdminUsers } from './pages/admin/Users';
import { AdminUserEdit } from './pages/admin/UserEdit';
import { AdminSettings } from './pages/admin/Settings';
import { AdminEmail } from './pages/admin/Email';
import { AdminEmailTemplateEdit } from './pages/admin/EmailTemplateEdit';
import { AdminEmailCampaignEdit } from './pages/admin/EmailCampaignEdit';
import { AdminSecurity } from './pages/admin/Security';
import { AdminMedia } from './pages/admin/Media';
import { AdminCoupons } from './pages/admin/Coupons';
import { AdminMarketingGraphics } from './pages/admin/MarketingGraphics';
import { AdminShop } from './pages/admin/Shop';
import { Shop, ShopCart, ShopItem } from './pages/shop/Shop';
import { PodLayout } from './pages/admin/pod/PodLayout';
import { PodDashboard } from './pages/admin/pod/PodDashboard';
import { PodListings, PodListingDetail } from './pages/admin/pod/PodListings';
import { PodCycles, PodCycleDetail } from './pages/admin/pod/PodCycles';
import { PodCatalogExport } from './pages/admin/pod/PodCatalogExport';
import { PodRetailers, PodRetailerDetail } from './pages/admin/pod/PodRetailers';
import { PodProduction, PodPurchaseOrders } from './pages/admin/pod/PodProduction';
import { PodPayouts } from './pages/admin/pod/PodPayouts';
import { PodPreflight } from './pages/admin/pod/PodPreflight';
import { PodSettings } from './pages/admin/pod/PodSettings';
import { PodPublishers, PodPublisherDetail } from './pages/admin/pod/PodPublishers';
import { PodOrders, PodFulfillment } from './pages/admin/pod/PodOrders';
import { PodReturns, PodFiles, PodBarcodes, PodInventory, PodAnalytics, PodActivity } from './pages/admin/pod/PodMore';
import { PodCatalogPrint } from './pages/admin/pod/PodCatalogPrint';

/** The program's pages used to live under /distribution (and /print-on-demand before that); old links land on the same page. */
function RedirectFromDistribution() {
  const { pathname, search, hash } = useLocation();
  const rest = pathname.replace(/^\/(distribution|print-on-demand)\/?/, '');
  return <Navigate to={`/${rest}${search}${hash}`} replace />;
}
/** The publisher portal used to live at /partner; emailed deep links keep their page. */
function RedirectToPublisher() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`${pathname.replace(/^\/partner/, '/publisher')}${search}${hash}`} replace />;
}

export const router = createBrowserRouter([
  {
    path: '/',
    element: <BistroLayout />,
    errorElement: <CrashScreen />,
    children: [
      { index: true, element: <PrintOnDemand /> },
      { path: 'catalog', element: <PodCatalog /> },
      { path: 'catalog/:key', element: <PodTitle /> },
      { path: 'apply', element: <PodApply /> },
      { path: 'info', element: <RequestInfo /> },
      { path: 'handbook', element: <PublisherHandbook /> },
      { path: 'pos', element: <PodPosGuide /> },
      { path: 'specs', element: <Specs /> },
      { path: 'publishers', element: <PrintOnDemand section="publishers" /> },
      { path: 'retailers', element: <PrintOnDemand section="retailers" /> },
      { path: 'publishers/:slug', element: <PodPublisherPage /> },
      { path: 'directory', element: <Navigate to="/directory/publishers" replace /> },
      { path: 'directory/publishers', element: <Directory kind="publishers" /> },
      { path: 'directory/shops', element: <Directory kind="shops" /> },
      { path: 'distribution', element: <RedirectFromDistribution /> },
      { path: 'distribution/*', element: <RedirectFromDistribution /> },
      { path: 'print-on-demand', element: <RedirectFromDistribution /> },
      { path: 'print-on-demand/*', element: <RedirectFromDistribution /> },
      { path: 'order/:number', element: <OrderConfirmation /> },
      { path: 'login', element: <Login /> },
      { path: 'register', element: <Register /> },
      { path: 'forgot-password', element: <ForgotPassword /> },
      { path: 'reset-password', element: <ResetPassword /> },
      { path: 'account/setup', element: <AccountSetup /> },
      {
        path: 'account',
        element: <AccountLayout />,
        children: [
          { index: true, element: <AccountProfile /> },
          { path: 'profile', element: <AccountProfile /> },
          { path: 'password', element: <AccountPassword /> },
        ],
      },
      {
        path: 'publisher',
        element: <PublisherLayout />,
        children: [
          { index: true, element: <PublisherDashboard /> },
          { path: 'listings', element: <PublisherListings /> },
          { path: 'listings/:id', element: <PublisherListingEdit /> },
          { path: 'purchase-orders', element: <PublisherPurchaseOrders /> },
          { path: 'purchase-orders/:id', element: <PublisherPurchaseOrders /> },
          { path: 'statements', element: <PublisherStatements /> },
          { path: 'statements/:id', element: <PublisherStatements /> },
          { path: 'files', element: <PublisherFiles /> },
          { path: 'assets', element: <PublisherProfile /> },
          { path: 'barcodes', element: <PublisherBarcodes /> },
          { path: 'print-orders', element: <PublisherPrintOrders /> },
          { path: 'resources', element: <PublisherResources /> },
        ],
      },
      { path: 'partner/*', element: <RedirectToPublisher /> },
      {
        path: 'retailer',
        element: <RetailerLayout />,
        children: [
          { index: true, element: <RetailerDashboard /> },
          { path: 'catalog', element: <RetailerCatalog /> },
          { path: 'orders', element: <RetailerOrders /> },
          { path: 'orders/:number', element: <RetailerOrders /> },
          { path: 'returns', element: <RetailerReturns /> },
          { path: 'shipments', element: <RetailerShipments /> },
          { path: 'downloads', element: <RetailerDownloads /> },
          { path: 'integrations', element: <RetailerIntegrations /> },
          { path: 'profile', element: <RetailerProfile /> },
        ],
      },
      { path: 'about', element: <About /> },
      { path: 'file-prep', element: <FilePrep /> },
      { path: 'file-check', element: <FileCheck /> },
      { path: 'resources/file-prep', element: <Navigate to="/file-prep" replace /> },
      { path: 'resources/file-check', element: <Navigate to="/file-check" replace /> },
      { path: 'press', element: <Press /> },
      { path: 'press/:slug', element: <PressRelease /> },
      { path: 'shop', element: <Shop /> },
      { path: 'shop/cart', element: <ShopCart /> },
      { path: 'shop/:slug', element: <ShopItem /> },
      { path: 'terms', element: <Terms /> },
      { path: 'privacy', element: <Privacy /> },
      { path: 'returns', element: <Returns /> },
      { path: 'copyright', element: <Copyright /> },
      { path: 'contact', element: <Contact /> },
    ],
  },
  {
    path: '/admin',
    element: <AdminLayout />,
    errorElement: <CrashScreen />,
    children: [
      { index: true, element: <Navigate to="/admin/pod" replace /> },
      {
        path: 'pod',
        element: <PodLayout />,
        children: [
          { index: true, element: <PodDashboard /> },
          { path: 'listings', element: <PodListings /> },
          { path: 'listings/:id', element: <PodListingDetail /> },
          { path: 'cycles', element: <PodCycles /> },
          { path: 'cycles/:id', element: <PodCycleDetail /> },
          { path: 'cycles/:id/print', element: <PodCatalogPrint /> },
          { path: 'catalog-export', element: <PodCatalogExport /> },
          { path: 'retailers', element: <PodRetailers /> },
          { path: 'retailers/:id', element: <PodRetailerDetail /> },
          { path: 'production', element: <PodProduction /> },
          { path: 'purchase-orders', element: <PodPurchaseOrders /> },
          { path: 'payouts', element: <PodPayouts /> },
          { path: 'preflight', element: <PodPreflight /> },
          { path: 'settings', element: <PodSettings /> },
          { path: 'publishers', element: <PodPublishers /> },
          { path: 'publishers/:id', element: <PodPublisherDetail /> },
          { path: 'orders', element: <PodOrders /> },
          { path: 'fulfillment', element: <PodFulfillment /> },
          { path: 'inventory', element: <PodInventory /> },
          { path: 'returns', element: <PodReturns /> },
          { path: 'files', element: <PodFiles /> },
          { path: 'barcodes', element: <PodBarcodes /> },
          { path: 'analytics', element: <PodAnalytics /> },
          { path: 'activity', element: <PodActivity /> },
        ],
      },
      { path: 'users', element: <AdminUsers /> },
      { path: 'users/:id', element: <AdminUserEdit /> },
      { path: 'email', element: <AdminEmail /> },
      { path: 'email/templates/:id', element: <AdminEmailTemplateEdit /> },
      { path: 'email/campaigns/:id', element: <AdminEmailCampaignEdit /> },
      { path: 'media', element: <AdminMedia /> },
      { path: 'coupons', element: <AdminCoupons /> },
      { path: 'marketing-graphics', element: <AdminMarketingGraphics /> },
      { path: 'shop', element: <AdminShop /> },
      { path: 'accounting', element: <AdminAccounting /> },
      { path: 'managers', element: <AdminManagers /> },
      { path: 'crm', element: <AdminCrm /> },
      { path: 'my-commission', element: <MyCommission /> },
      { path: 'settings', element: <AdminSettings /> },
      { path: 'security', element: <AdminSecurity /> },
      { path: 'sentinel', element: <AdminSentinel /> },
    ],
  },
  // A pathless layout with a catch-all child: an index child under a splat never matches, which left this page blank.
  { element: <BistroLayout />, errorElement: <CrashScreen />, children: [{ path: '*', element: <NotFound /> }] },
]);
