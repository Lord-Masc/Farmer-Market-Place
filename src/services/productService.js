import { supabase } from './supabase';

export const productService = {
  // Fetch all products
  async getAllProducts() {
    const { data, error } = await supabase
      .from('products')
      .select('*');
    
    if (error) throw error;
    return data;
  },

  // Fetch products by category
  async getProductsByCategory(category) {
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .eq('category', category);
    
    if (error) throw error;
    return data;
  },

  // Search + filter + sort + paginate products, server-side via PostgREST.
  // sort: 'newest' | 'price-asc' | 'price-desc'. Prices sort on user_price,
  // the price the buyer sees (price is a nullable legacy column). Returns
  // { data, count, page, pageSize, totalPages }; count/totalPages are null
  // when the backend answers without a Content-Range (e.g. the e2e mock) —
  // callers must then page off data.length instead of totalPages.
  async searchProducts({ search = '', category = 'All', sort = 'newest', page = 1, pageSize = 12 } = {}) {
    const safePage = Math.max(1, page);
    let query = supabase.from('products').select('*', { count: 'exact' });

    if (category && category !== 'All') query = query.eq('category', category);

    const term = (search || '').trim();
    if (term) query = query.ilike('name', `%${term.replace(/[%_]/g, '')}%`);

    if (sort === 'price-asc') query = query.order('user_price', { ascending: true });
    else if (sort === 'price-desc') query = query.order('user_price', { ascending: false });
    else query = query.order('created_at', { ascending: false });

    const from = (safePage - 1) * pageSize;
    const { data, error, count } = await query.range(from, from + pageSize - 1);

    if (error) throw error;
    return {
      data: data || [],
      count,
      page: safePage,
      pageSize,
      totalPages: count == null ? null : Math.max(1, Math.ceil(count / pageSize)),
    };
  },

  // Fetch a single product by ID
  async getProductById(id) {
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .eq('id', id)
      .single();
    
    if (error) throw error;
    return data;
  },

  // Add a new product (for farmers)
  async addProduct(product) {
    const { data, error } = await supabase
      .from('products')
      .insert([product]);
    
    if (error) throw error;
    return data;
  },

  // Update an existing product
  async updateProduct(id, updates) {
    const { data, error } = await supabase
      .from('products')
      .update(updates)
      .eq('id', id);
    
    if (error) throw error;
    return data;
  },

  // Delete a product (owner-scoped when the caller's farmer id is given)
  async deleteProduct(id, farmerId) {
    let query = supabase
      .from('products')
      .delete()
      .eq('id', id);

    if (farmerId) query = query.eq('farmer_id', farmerId);

    const { error } = await query;

    if (error) throw error;
  }
};
