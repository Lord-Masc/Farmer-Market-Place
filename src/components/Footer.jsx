import React from 'react';
import { Link } from 'react-router-dom';

// Only links that lead somewhere real. Pages that do not exist yet
// (privacy, terms, blog, social profiles) are not linked until they do.
const columns = [
  {
    heading: 'Platform',
    links: [
      { label: 'How It Works', href: '/#how-it-works' },
      { label: 'Features', href: '/#features' },
      { label: 'For Farmers/Buyers', href: '/#for-farmers-buyers' },
      { label: 'Transparency', to: '/transparency' },
    ],
  },
  {
    heading: 'Marketplace',
    links: [
      { label: 'Browse Produce', to: '/products' },
      { label: 'Login', to: '/login' },
      { label: 'Create Account', to: '/signup' },
    ],
  },
];

const linkClass = 'font-dmsans text-[0.87rem] text-white/40 hover:text-green-fresh transition-colors decoration-transparent';

const Footer = () => {
  return (
    <footer className="bg-[#111d17] pt-[4rem] px-[5%] pb-[2rem] text-white/50 reveal">
      <div className="max-w-[1400px] mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-[3rem] tracking-wide mb-[3rem]">

        {/* Column 1 - Brand */}
        <div className="lg:col-span-2">
          <div className="font-playfair text-[1.5rem] font-black cursor-pointer mb-[1rem]">
            <span className="text-white/90">Agro</span>
            <span className="text-amber">Connect</span>
          </div>
          <p className="font-dmsans text-[0.87rem] font-light text-white/40 max-w-[260px] leading-[1.6]">
            Empowering India's farmers by connecting them directly with buyers. No middlemen. Fair prices. Fresh produce.
          </p>
        </div>

        {columns.map((column) => (
          <div key={column.heading} className="flex flex-col gap-[0.7rem]">
            <h2 className="font-dmsans text-[0.82rem] font-semibold uppercase tracking-[0.1em] text-white/70 mb-2">{column.heading}</h2>
            {column.links.map((link) => (
              link.to ? (
                <Link key={link.label} to={link.to} className={linkClass}>
                  {link.label}
                </Link>
              ) : (
                <a key={link.label} href={link.href} className={linkClass}>
                  {link.label}
                </a>
              )
            ))}
          </div>
        ))}

      </div>

      <div className="max-w-[1400px] mx-auto border-t border-white/5 pt-[1.5rem] flex flex-wrap justify-between items-center gap-[1rem]">
        <span className="font-dmsans text-[0.85rem] text-white/40 font-light">
          © 2025 AgroConnect Technologies Pvt. Ltd. · Made with 🌾 in India
        </span>
      </div>
    </footer>
  );
};

export default Footer;
