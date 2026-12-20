import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { RegionProvider } from "./context/RegionContext";
import ProtectedRoute from "./components/ProtectedRoute";
import ErrorBoundary from "./components/ErrorBoundary";

import Landing from "./pages/Landing";
const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Analysis = lazy(() => import("./pages/Analysis"));
const RiskMap = lazy(() => import("./pages/RiskMap"));
const PriorityZones = lazy(() => import("./pages/PriorityZones"));
const Recommendations = lazy(() => import("./pages/Recommendations"));
const CitizenValidation = lazy(() => import("./pages/CitizenValidation"));
const About = lazy(() => import("./pages/About"));

function withProviders(children) {
  return (
    <RegionProvider>
      <ProtectedRoute><ErrorBoundary>{children}</ErrorBoundary></ProtectedRoute>
    </RegionProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<p className="p-6" role="status">Loading Bhoomi-Drishti…</p>}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/dashboard" element={withProviders(<Dashboard />)} />
          <Route path="/analysis" element={withProviders(<Analysis />)} />
          <Route path="/risk-map" element={withProviders(<RiskMap />)} />
          <Route path="/priority-zones" element={withProviders(<PriorityZones />)} />
          <Route path="/recommendations" element={withProviders(<Recommendations />)} />
          <Route path="/validation" element={withProviders(<CitizenValidation />)} />
          <Route path="/about" element={withProviders(<About />)} />
          <Route path="*" element={<Landing />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
