import { Component, lazy, Suspense, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { AuthProvider, useAuth } from "./lib/auth";
import { Layout } from "./components/Layout";
import { PageLoader, ToastProvider } from "./components/ui";
import { LoginPage } from "./pages/Login";
import { Logo } from "./components/Logo";
import { PAGES, overviewPath } from "./lib/pages";
import { BrandRedirect, BrandScope, Splash, brandFromUrl } from "./lib/brandRoutes";
import { prefetch, setBrand } from "./lib/api";

const HomePage = lazy(PAGES.home);
const InboxPage = lazy(PAGES.inbox);
const ContactsPage = lazy(PAGES.contacts);
const AutomationsPage = lazy(PAGES.automations);
const BuilderPage = lazy(PAGES.builder);
const BroadcastsPage = lazy(PAGES.broadcasts);
const AIPage = lazy(PAGES.ai);
const SettingsPage = lazy(PAGES.settings);
const IntegrationsPage = lazy(PAGES.integrations);
const ConsentPage = lazy(() => import("./pages/Consent").then((m) => ({ default: m.ConsentPage })));

// URLs are /<brand-slug>/<page>/... Pick the brand from the URL right away, then start loading the
// page chunk and its first data in parallel with the sign-in check, and the other pages when idle.
const segs = location.pathname.split("/").filter(Boolean);
const urlBrand = brandFromUrl();
if (urlBrand) setBrand(urlBrand);
const inner = urlBrand ? segs.slice(1) : segs;
const first = (inner[0] || "home") as keyof typeof PAGES;
if (first in PAGES) void PAGES[first]().catch(() => undefined);
if (first === "automations" && inner[1]) void PAGES.builder().catch(() => undefined);
if (first === "home" && urlBrand && localStorage.getItem("ac_user")) {
  void PAGES.homeCharts().catch(() => undefined);
  prefetch(overviewPath());
  prefetch("/instagram/accounts");
}
const idle = (cb: () => void) => ("requestIdleCallback" in window ? (window as unknown as { requestIdleCallback: (f: () => void) => void }).requestIdleCallback(cb) : setTimeout(cb, 1200));
idle(() => Object.values(PAGES).forEach((p) => void p().catch(() => undefined)));

// After a new deploy, an old tab can ask for a chunk file that no longer exists. Reload once to pick up
// the new version instead of showing a broken screen.
window.addEventListener("vite:preloadError", (e) => {
  e.preventDefault();
  if (sessionStorage.getItem("ac_reloaded") !== "1") {
    sessionStorage.setItem("ac_reloaded", "1");
    location.reload();
  }
});
setTimeout(() => sessionStorage.removeItem("ac_reloaded"), 10_000);

// Catches any render crash so the screen never goes blank; offers a one-click recovery.
class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error("ChatOS crashed", error);
    const chunk = /Loading chunk|dynamically imported module|Importing a module script failed/i.test(error.message);
    if (chunk && sessionStorage.getItem("ac_reloaded") !== "1") {
      sessionStorage.setItem("ac_reloaded", "1");
      location.reload();
    }
  }
  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid h-full min-h-[60vh] place-items-center p-6">
        <div className="max-w-sm text-center">
          <div className="mx-auto mb-4 w-fit">
            <Logo size={44} />
          </div>
          <h2 className="text-lg font-semibold">Something glitched on this screen</h2>
          <p className="mt-1.5 text-sm text-muted">Your data is safe. Try again, and if it keeps happening, reload the page.</p>
          <p className="mt-3 truncate rounded-lg bg-panel-2 px-3 py-1.5 font-mono text-[11px] text-faint">{this.state.error.message}</p>
          <div className="mt-5 flex justify-center gap-2">
            <button onClick={() => this.setState({ error: null })} className="h-9 rounded-xl border border-line-2 px-4 text-sm hover:bg-fg/5">
              Try again
            </button>
            <button onClick={() => location.reload()} className="brand-gradient inline-flex h-9 items-center gap-2 rounded-xl px-4 text-sm font-semibold">
              <RefreshCw className="size-4" /> Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}

function Gate() {
  const { loading, user, setupNeeded } = useAuth();
  const loc = useLocation();
  if (loading) return <Splash />;
  if (!user || setupNeeded) {
    if (loc.pathname !== "/login") return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
    return <LoginPage />;
  }
  if (loc.pathname === "/login") {
    const next = new URLSearchParams(loc.search).get("next");
    return <Navigate to={next && next.startsWith("/") && !next.startsWith("//") ? next : "/"} replace />;
  }
  return (
    <Routes>
      <Route index element={<BrandRedirect />} />
      {/* One-click connect consent screen: outside any brand, no sidebar. */}
      <Route path="oauth/authorize" element={<Page el={<ConsentPage />} />} />
      {/* Old links without a brand slug ("/inbox/123") go to the same page of the current brand. */}
      {LEGACY.map((p) => (
        <Route key={p} path={`${p}/*`} element={<BrandRedirect />} />
      ))}
      <Route
        path=":brand"
        element={
          <BrandScope>
            <Layout />
          </BrandScope>
        }
      >
        <Route index element={<Page el={<HomePage />} />} />
        <Route path="inbox" element={<Page el={<InboxPage />} />} />
        <Route path="inbox/comments" element={<Page el={<InboxPage />} />} />
        <Route path="inbox/comments/:commentId" element={<Page el={<InboxPage />} />} />
        <Route path="inbox/:id" element={<Page el={<InboxPage />} />} />
        <Route path="contacts" element={<Page el={<ContactsPage />} />} />
        <Route path="contacts/:id" element={<Page el={<ContactsPage />} />} />
        <Route path="automations" element={<Page el={<AutomationsPage />} />} />
        <Route path="automations/:id" element={<Page el={<BuilderPage />} />} />
        <Route path="broadcasts" element={<Page el={<BroadcastsPage />} />} />
        <Route path="ai" element={<Page el={<AIPage />} />} />
        <Route path="settings" element={<Page el={<SettingsPage />} />} />
        <Route path="settings/:tab" element={<Page el={<SettingsPage />} />} />
        <Route path="integrations" element={<Page el={<IntegrationsPage />} />} />
        <Route path="*" element={<BrandHome />} />
      </Route>
    </Routes>
  );
}

const LEGACY = ["inbox", "contacts", "automations", "broadcasts", "ai", "settings", "integrations"];

// Unknown page inside a brand: that brand's Home.
function BrandHome() {
  const { brand } = useParams();
  return <Navigate to={`/${brand}`} replace />;
}

// Each page gets its own boundary + loader, so the sidebar stays put while a page loads or fails.
function Page({ el }: { el: ReactNode }) {
  const loc = useLocation();
  return (
    <ErrorBoundary resetKey={loc.pathname}>
      <Suspense fallback={<PageLoader />}>{el}</Suspense>
    </ErrorBoundary>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <Gate />
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
