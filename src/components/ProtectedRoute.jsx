import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

// Route guard: waits for auth to resolve, sends logged-out visitors to
// login (remembering where they were headed), and optionally requires a
// profile role. Data access stays enforced by the backend and RLS; this
// keeps logged-out users out of pages that would otherwise spin or break.
const ProtectedRoute = ({ children, role }) => {
  const { user, profile, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-cream" role="status" aria-label="Loading">
        <div className="w-12 h-12 border-4 border-green-mid border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (role && profile?.role !== role) {
    return <Navigate to="/" replace />;
  }

  return children;
};

export default ProtectedRoute;
