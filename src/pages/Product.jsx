import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import MandiPriceCard from '../components/MandiPriceCard';
import { productService } from '../services/productService';
import { PRODUCT_CATEGORIES } from '../utils/categories';

const Products = () => {
  const [activeCategory, setActiveCategory] = useState('All');
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(null);
  const [totalCount, setTotalCount] = useState(null);
  const [error, setError] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const PAGE_SIZE = 12;

  const categories = ['All', ...PRODUCT_CATEGORIES];

  // Debounce the search box so each keystroke does not fire a query.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    // Sequence guard: a slow earlier response must not overwrite the
    // results of a newer search, category, sort or page change.
    let cancelled = false;
    const fetchProducts = async () => {
      setLoading(true);
      setError('');
      try {
        const result = await productService.searchProducts({
          search,
          category: activeCategory,
          sort,
          page,
          pageSize: PAGE_SIZE,
        });
        if (cancelled) return;
        setProducts(result.data || []);
        setTotalPages(result.totalPages);
        setTotalCount(result.count);
      } catch (fetchError) {
        if (cancelled) return;
        console.error("Error fetching products:", fetchError.message);
        // A failed fetch is an error, not an empty catalogue: say so and
        // offer a retry instead of "No products found".
        setError('Could not load products right now. Check your connection and try again.');
        setProducts([]);
        setTotalPages(null);
        setTotalCount(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchProducts();
    return () => { cancelled = true; };
  }, [activeCategory, search, sort, page, retryCount]);

  const handleCategory = (cat) => {
    setActiveCategory(cat);
    setPage(1);
  };

  const handleSearchChange = (value) => {
    setSearchInput(value);
    setPage(1);
  };

  const handleSortChange = (value) => {
    setSort(value);
    setPage(1);
  };

  // Without an exact count the backend gives no totalPages; a short page
  // is then the only signal that there is no next page.
  const hasNextPage = totalPages != null ? page < totalPages : products.length === PAGE_SIZE;

  const filteredProducts = products;

  return (
    <div className="min-h-screen font-dmsans bg-cream">
      <Navbar />

      <main className="pt-32 pb-20 px-[5%] max-w-[1400px] mx-auto">
        <header className="mb-12">
          <h1 className="font-playfair text-4xl font-black text-green-deep mb-4">Fresh Produce Marketplace</h1>
          <p className="text-[#4a4a4a] text-lg max-w-[600px]">Browse and order directly from local farms. No middlemen, just fresh food at fair prices.</p>
        </header>

        {/* Filter and Search Bar */}
        <div className="flex flex-col lg:flex-row gap-6 justify-between items-start lg:items-center mb-10">
          <div className="flex flex-wrap gap-2">
            {categories.map(cat => (
              <button
                key={cat}
                onClick={() => handleCategory(cat)}
                aria-pressed={activeCategory === cat}
                className={`px-6 py-2.5 rounded-full text-sm font-semibold transition-all duration-300 ${activeCategory === cat ? 'bg-green-deep text-white shadow-md' : 'bg-cream-dark text-[#4a4a4a] hover:bg-green-mid hover:text-white'}`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-4 w-full lg:w-auto">
            <div className="w-full lg:w-[400px] relative">
              <input
                type="text"
                value={searchInput}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Search fruits, vegetables, grains..."
                aria-label="Search products by name"
                className="w-full bg-white rounded-full pl-12 pr-6 py-3.5 text-sm shadow-sm border border-transparent focus:border-green-fresh focus:outline-none transition-all"
              />
              <span className="absolute left-5 top-1/2 -translate-y-1/2 text-lg" aria-hidden="true">🔍</span>
            </div>

            <select
              value={sort}
              onChange={(e) => handleSortChange(e.target.value)}
              aria-label="Sort products"
              className="bg-white rounded-full px-5 py-3.5 text-sm font-semibold text-green-deep shadow-sm border border-transparent focus:border-green-fresh focus:outline-none cursor-pointer"
            >
              <option value="newest">Newest first</option>
              <option value="price-asc">Price: Low to High</option>
              <option value="price-desc">Price: High to Low</option>
            </select>
          </div>
        </div>

        {totalCount != null && !loading && (
          <p className="text-sm text-[#4a4a4a] mb-6" aria-live="polite">
            {totalCount} product{totalCount === 1 ? '' : 's'} found
          </p>
        )}

        {/* Product Grid */}
        {loading ? (
            <div className="flex flex-col items-center justify-center py-20">
                <div className="w-12 h-12 border-4 border-green-mid border-t-transparent rounded-full animate-spin mb-4"></div>
                <p className="text-green-mid font-medium italic">Harvesting fresh produce...</p>
            </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
            {filteredProducts.map(product => (
              <div 
                key={product.id}
                className="bg-white rounded-[24px] p-6 shadow-sm border border-transparent hover:border-green-fresh hover:shadow-[0_20px_50px_rgba(45,106,79,0.08)] transition-all duration-300 group"
              >
                {product.image_url_1 ? (
                  <img src={product.image_url_1} alt={product.name} className="w-full h-40 object-cover rounded-[20px] mb-6 group-hover:scale-105 transition-transform duration-300" />
                ) : (
                  <div className="w-full h-40 bg-cream-dark rounded-[20px] flex items-center justify-center text-6xl mb-6 group-hover:scale-105 transition-transform duration-300">
                    🌾
                  </div>
                )}
                
                <div className="flex justify-between items-start mb-1">
                  <span className="text-xs font-bold text-green-mid uppercase tracking-wider">{product.category}</span>
                </div>
                
                <h2 className="font-playfair text-xl font-bold text-green-deep mb-1">{product.name}</h2>
                {product.address && <p className="text-xs text-gray-500 mb-4 tracking-wide">📍 {product.address}</p>}
                
                <div className="flex items-center justify-between mt-auto">
                  <div>
                    <span className="text-xl font-black text-green-deep">₹{product.user_price ?? product.price}</span>
                    <span className="text-xs text-gray-400 font-medium ml-1">/{product.unit}</span>
                  </div>
                  
                  {product.farmer_id && <Link to={`/checkout?productId=${product.id}`} className="px-4 py-2 bg-green-deep text-white rounded-full font-bold text-sm hover:bg-green-mid transition-all shadow-md">Buy Now</Link>}
                </div>

                <MandiPriceCard commodity={product.name} compact />

                {product.farmer_id && (
                  <Link to={`/farmers/${product.farmer_id}`} className="block mt-4 text-sm font-bold text-green-mid hover:text-green-deep transition-colors">
                    View farmer passport →
                  </Link>
                )}
              </div>
            ))}
          </div>
        )}

        {!loading && error && (
          <div className="py-20 text-center" role="alert">
            <span className="text-6xl mb-6 block" aria-hidden="true">⚠️</span>
            <p className="text-gray-600 font-medium mb-6">{error}</p>
            <button
              type="button"
              onClick={() => setRetryCount((count) => count + 1)}
              className="px-6 py-3 bg-green-deep text-white rounded-full font-bold text-sm hover:bg-green-mid transition-all shadow-md"
            >
              Try again
            </button>
          </div>
        )}

        {!loading && !error && filteredProducts.length === 0 && (
          <div className="py-20 text-center">
            <span className="text-6xl mb-6 block" aria-hidden="true">🚫</span>
            <p className="text-gray-500 font-medium">No products found matching your search.</p>
          </div>
        )}

        {!loading && filteredProducts.length > 0 && (
          <nav className="flex items-center justify-center gap-4 mt-12" aria-label="Product pages">
            <button
              type="button"
              onClick={() => setPage(page - 1)}
              disabled={page <= 1}
              className="px-5 py-2.5 rounded-full text-sm font-bold bg-cream-dark text-[#4a4a4a] hover:bg-green-mid hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              ← Previous
            </button>
            <span className="text-sm font-semibold text-green-deep" aria-live="polite">
              Page {page}{totalPages != null ? ` of ${totalPages}` : ''}
            </span>
            <button
              type="button"
              onClick={() => setPage(page + 1)}
              disabled={!hasNextPage}
              className="px-5 py-2.5 rounded-full text-sm font-bold bg-cream-dark text-[#4a4a4a] hover:bg-green-mid hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Next →
            </button>
          </nav>
        )}
      </main>

      <Footer />
    </div>
  );
};

export default Products;
