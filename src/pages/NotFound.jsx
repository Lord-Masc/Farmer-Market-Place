import React from 'react';
import { Link } from 'react-router-dom';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';

const NotFound = () => (
  <div className="min-h-screen font-dmsans bg-cream">
    <Navbar />
    <main className="pt-40 pb-24 px-[5%] max-w-[700px] mx-auto text-center">
      <p className="text-6xl mb-6" aria-hidden="true">🌾</p>
      <h1 className="font-playfair text-4xl font-black text-green-deep mb-4">Page not found</h1>
      <p className="text-[#4a4a4a] text-lg mb-10">This page does not exist. Head back to the marketplace to keep browsing fresh produce.</p>
      <Link to="/products" className="inline-block px-8 py-3.5 bg-green-deep text-white rounded-full font-bold text-sm hover:bg-green-mid transition-all shadow-md">
        Go to Marketplace
      </Link>
    </main>
    <Footer />
  </div>
);

export default NotFound;
