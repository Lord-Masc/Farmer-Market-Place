import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../services/supabase';
import { escrowFetch, listDisputes, passportFetch, uploadImage, listTransporters, quoteShipment, createShipment } from '../services/escrowApi';
import CropPassportCard from '../components/CropPassportCard';
import MandiPriceCard from '../components/MandiPriceCard';
import NetEarnings from '../components/NetEarnings';
import { validateImageFile } from '../utils/fileValidation';
import { ensureGoogleMaps } from '../utils/loadGoogleMaps';

const FarmerDashboard = () => {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') || 'Dashboard';
  const setActiveTab = (tab) => setSearchParams({ tab });
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  
  // Products State
  const [showAddModal, setShowAddModal] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  // Disputes keyed by order id (Stage 7): best-effort — a failed read
  // leaves the map empty and the file link still goes to /disputes.
  const [orderDisputes, setOrderDisputes] = useState({});

  useEffect(() => {
    if (!user) return;
    listDisputes().then((res) => {
      const map = {};
      (res.disputes || []).forEach((d) => { if (d.order_id) map[d.order_id] = d.id; });
      setOrderDisputes(map);
    }).catch(() => {});
  }, [user]);
  const [editingProduct, setEditingProduct] = useState(null);
  const [productToDelete, setProductToDelete] = useState(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [processingOrders, setProcessingOrders] = useState({});

  // Ship-with-transporter booking (Stage 6): the Ship button opens this
  // modal instead of flipping the order straight to SHIPPED.
  const [shipOrderId, setShipOrderId] = useState(null);
  const [shipTransporters, setShipTransporters] = useState([]);
  const [shipLoading, setShipLoading] = useState(false);
  const [shipSelected, setShipSelected] = useState('');
  const [shipQuote, setShipQuote] = useState(null);
  const [shipQuoteLoading, setShipQuoteLoading] = useState(false);
  const [shipWindowStart, setShipWindowStart] = useState('');
  const [shipWindowEnd, setShipWindowEnd] = useState('');
  const [shipError, setShipError] = useState('');
  const [shipBooking, setShipBooking] = useState(false);
  const [shipBookedId, setShipBookedId] = useState(null);
  const [escrowNotification, setEscrowNotification] = useState({ show: false, orderId: null, amount: 0 });
  const [showListingSuccess, setShowListingSuccess] = useState(false);
  const [listingSuccessMsg, setListingSuccessMsg] = useState("");
  const [lightbox, setLightbox] = useState({ show: false, images: [], index: 0, productName: '' });
  
  // Crop Passport State (Stage 2): one passport per product, public only
  // once the farmer is verified — the backend enforces both.
  const [passports, setPassports] = useState([]);
  const [passportStats, setPassportStats] = useState(null);
  const [passportsLoading, setPassportsLoading] = useState(true);
  const [passportError, setPassportError] = useState('');
  const [showPassportForm, setShowPassportForm] = useState(false);
  const [passportSaving, setPassportSaving] = useState(false);
  const [passportFormError, setPassportFormError] = useState('');
  const [passportForm, setPassportForm] = useState({
    product_id: '', crop: '', variety: '', quantity: '', unit: 'kg',
    harvest_date: '', quality_grade: 'ungraded',
  });
  const [passportPhotos, setPassportPhotos] = useState([]);

  // Form State
  const [formData, setFormData] = useState({
    name: '',
    quantity: '',
    unit: 'kg',
    user_price: '',
    description: '',
    category: 'Vegetables',
    address: ''
  });

  // Photo Upload State
  const [photo1, setPhoto1] = useState(null);
  const [photo2, setPhoto2] = useState(null);
  const [preview1, setPreview1] = useState(null);
  const [preview2, setPreview2] = useState(null);

  // Location State
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [userLocation, setUserLocation] = useState(null);
  const [locationName, setLocationName] = useState('Set Farm Area');
  const [suggestions, setSuggestions] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  const reverseGeocode = (lat, lng) => {
    const fallbackGeocode = async (lat, lng) => {
        try {
            // (1) Attempt Direct Google API (Might hit CORS)
            const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
            if (!apiKey) throw new Error('Google Maps API key not configured');
            const res = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${apiKey}`);
            const data = await res.json();
            if (data.results && data.results[0]) {
                const components = data.results[0].address_components;
                let city = ''; let state = ''; let dist = '';
                components.forEach(c => {
                    if (c.types.includes('locality')) city = c.long_name;
                    if (c.types.includes('administrative_area_level_2')) dist = c.long_name;
                    if (c.types.includes('administrative_area_level_1')) state = c.long_name;
                });
                setLocationName(`${city || dist || "City"}, ${state || "State"}`);
                return;
            }
        } catch (e) {
            // (2) Triple Fallback: High-speed, CORS-friendly Geocoder (BigDataCloud)
            try {
                const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`);
                const data = await res.json();
                const city = data.locality || data.city || data.principalSubdivision;
                const state = data.principalSubdivision;
                if (city && state) setLocationName(`${city}, ${state}`);
                else if (city) setLocationName(city);
                else setLocationName("Region Active");
            } catch (err) {
                setLocationName("Location Resolved");
            }
        }
    };

    if (!window.google || !window.google.maps || !window.google.maps.Geocoder) {
        fallbackGeocode(lat, lng);
        return;
    }

    const geocoder = new window.google.maps.Geocoder();
    const latlng = { lat: parseFloat(lat), lng: parseFloat(lng) };

    geocoder.geocode({ location: latlng }, (results, status) => {
        if (status === "OK" && results[0]) {
            const components = results[0].address_components;
            let city = ''; let state = ''; let dist = '';
            components.forEach(c => {
                if (c.types.includes('locality')) city = c.long_name;
                if (c.types.includes('administrative_area_level_2')) dist = c.long_name;
                if (c.types.includes('administrative_area_level_1')) state = c.long_name;
            });
            setLocationName(`${city || dist || "City"}, ${state || "State"}`);
        } else {
            fallbackGeocode(lat, lng);
        }
    });
  };

  // Custom Search Handler (Failover for Google Autocomplete)
  const handleSearchSuggestions = async (val) => {
    if (val.length < 3) { setSuggestions([]); return; }
    setIsSearching(true);
    try {
        const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?localityLanguage=en&address=${encodeURIComponent(val)}`);
        const data = await res.json();
        const results = [];
        if (data.locality) results.push({ name: `${data.locality}, ${data.principalSubdivision}`, lat: data.latitude, lng: data.longitude });
        
        const nomRes = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(val)}&format=json&limit=3&countrycodes=in`);
        const nomData = await nomRes.json();
        nomData.forEach(item => {
            results.push({ name: item.display_name, lat: parseFloat(item.lat), lng: parseFloat(item.lon) });
        });
        setSuggestions(results);
    } catch (err) { console.error("Search failed", err); }
    finally { setIsSearching(false); }
  };

  const handleSelectLocation = async (loc) => {
    try {
        setLoading(true);
        await supabase.from('profiles').update({ address: loc.name, latitude: loc.lat, longitude: loc.lng }).eq('id', user.id);
        setUserLocation({ lat: loc.lat, lng: loc.lng });
        setLocationName(loc.name);
        setFormData(prev => ({ ...prev, address: loc.name })); // Auto-fill product address
        setShowLocationModal(false);
    } catch (e) { alert(e.message); }
    finally { setLoading(false); }
  };

  // Load the Google SDK only if a key is configured; reverseGeocode
  // falls back to a keyless geocoder when it is not.
  useEffect(() => {
    if (userLocation && locationName === 'Set Farm Area') {
        ensureGoogleMaps().finally(() => {
            reverseGeocode(userLocation.lat, userLocation.lng);
        });
    }
  }, [userLocation, locationName]);

  const tabs = ['Dashboard', 'My Products', 'Crop Passports', 'Orders', 'Payment Track', 'Analytics', 'Settings'];

  useEffect(() => {
    if (!user && !loading) {
      navigate('/login');
    }
  }, [user, loading, navigate]);

  useEffect(() => {
    const initFarmer = async () => {
      if (user) {
        setLoading(true);
        try {
          const { data, error } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .eq('role', 'farmer')
            .single();

          if (error) {
            setError('Could not find farmer profile.');
          } else {
            setProfile(data);
            if (data.address) setFormData(prev => ({ ...prev, address: data.address }));
            if (data.latitude && data.longitude) {
                setUserLocation({ lat: data.latitude, lng: data.longitude });
                if (data.address) setLocationName(data.address);
                else reverseGeocode(data.latitude, data.longitude);
            } else {
                // Only show modal if it hasn't been dismissed in this session
                if (!sessionStorage.getItem('farmerLocationDismissed')) {
                    setShowLocationModal(true);
                }
            }
            await Promise.all([fetchMyProducts(), fetchMyOrders(), fetchMyPassports()]);
          }
        } catch (err) {
          setError('An unexpected error occurred.');
        } finally {
          setLoading(false);
        }
      }
    };

    let ordersSubscription;

    if (user) {
        initFarmer();
        // Enable Realtime for Orders (Farmer Side)
        ordersSubscription = supabase
          .channel('farmer-orders')
          .on('postgres_changes', { 
              event: '*', 
              schema: 'public', 
              table: 'orders',
              filter: `farmer_id=eq.${user.id}`
          }, (payload) => {
              if (payload.new && (payload.new.status === 'PAID' || payload.new.status === 'PENDING')) {
                  setEscrowNotification({ 
                      show: true, 
                      orderId: payload.new.id, 
                      amount: payload.new.total_price,
                      type: payload.new.status === 'PAID' ? 'payment' : 'request'
                  });
                  setTimeout(() => setEscrowNotification({ show: false, orderId: null, amount: 0 }), 8000);
              }
              // Wait a fraction to ensure consistency
              setTimeout(() => {
                  fetchMyOrders();
              }, 500);
          })
          .subscribe();
    }

    return () => {
        if (ordersSubscription) ordersSubscription.unsubscribe();
    };
  }, [user]);

  const fetchMyProducts = async () => {
    const { data, error } = await supabase.from('products').select('*').eq('farmer_id', user.id).order('created_at', { ascending: false });
    if (!error) setProducts(data);
  };

  const fetchMyOrders = async () => {
    try {
        const { data: rawOrders, error } = await supabase.from('orders').select('*').eq('farmer_id', user.id).order('created_at', { ascending: false });
        
        if (error) {
            console.error("Farmer fetch error:", error);
            return;
        }

        // Fetch products manually
        const productIds = [...new Set(rawOrders.map(o => o.product_id).filter(Boolean))];
        const { data: products } = await supabase.from('products').select('*').in('id', productIds);
        const productsMap = {};
        if (products) products.forEach(p => productsMap[p.id] = p);

        const mergedOrders = rawOrders.map(o => ({
            ...o,
            product: productsMap[o.product_id] || {},
            buyer: { first_name: o.buyer_name || 'Buyer' }
        }));

        setOrders(mergedOrders || []);
    } catch (err) {
        console.error("Farmer Orders catch:", err);
        const { data: fallback } = await supabase.from('orders').select('*').eq('farmer_id', user.id);
        if (fallback) setOrders(fallback);
    }
  };

  // Rates arrive as fractions (0–1); tolerate a backend that already sends a
  // percent so a value can never render as e.g. 8500%.
  const formatPassportRate = (rate) => (rate == null ? 'Not enough data yet' : `${Math.round(rate > 1 ? rate : rate * 100)}%`);

  const fetchMyPassports = async () => {
    setPassportsLoading(true);
    setPassportError('');
    try {
        const data = await passportFetch('/mine');
        setPassports(data.lots || []);
        setPassportStats(data.stats ?? null);
    } catch (err) {
        setPassportError(err.message || 'Could not load your crop passports.');
    } finally {
        setPassportsLoading(false);
    }
  };

  // Products that can still get a passport: one passport per product, so
  // anything already in `passports` is excluded from the picker.
  const passportableProducts = products.filter((p) => {
    const hasPassport = passports.some((lot) => lot.product_id === p.id || lot.product_name === p.name);
    return !hasPassport;
  });

  const handleCreatePassport = async (e) => {
    e.preventDefault();
    const quantity = parseFloat(passportForm.quantity);
    if (!passportForm.product_id) {
        setPassportFormError('Choose a product for this passport.');
        return;
    }
    if (!passportForm.crop.trim()) {
        setPassportFormError('Enter the crop name.');
        return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
        setPassportFormError('Enter a valid quantity greater than 0.');
        return;
    }
    if (!passportForm.harvest_date) {
        setPassportFormError('Enter the harvest date.');
        return;
    }
    if (passportPhotos.length > 5) {
        setPassportFormError('Add at most 5 photos.');
        return;
    }

    setPassportSaving(true);
    setPassportFormError('');
    try {
        const photos = [];
        for (const file of passportPhotos) {
            photos.push(await uploadPhoto(file));
        }
        await passportFetch('/', {
            method: 'POST',
            body: {
                product_id: passportForm.product_id,
                crop: passportForm.crop.trim(),
                variety: passportForm.variety.trim() || undefined,
                quantity,
                unit: passportForm.unit,
                harvest_date: passportForm.harvest_date,
                quality_grade: passportForm.quality_grade,
                photos,
            },
        });
        setPassportForm({ product_id: '', crop: '', variety: '', quantity: '', unit: 'kg', harvest_date: '', quality_grade: 'ungraded' });
        setPassportPhotos([]);
        setShowPassportForm(false);
        await fetchMyPassports();
    } catch (err) {
        setPassportFormError(err.message || 'Could not create the passport.');
    } finally {
        setPassportSaving(false);
    }
  };

  const handleLogout = async (e) => {
    e.preventDefault();
    await signOut();
    navigate('/login');
  };

  const handlePhotoChange = (e, slot) => {
    const file = e.target.files[0];
    if (file) {
        if (slot === 1) {
            setPhoto1(file);
            setPreview1(URL.createObjectURL(file));
        } else {
            setPhoto2(file);
            setPreview2(URL.createObjectURL(file));
        }
    }
  };

  const uploadPhoto = async (file) => {
    const validationError = validateImageFile(file);
    if (validationError) throw new Error(validationError);

    // Server-side MIME/magic-byte/size checks happen in the backend
    // endpoint (Stage 0, H2); the returned URL is the stored image.
    return await uploadImage(file, 'product');
  };

  const handlePublishProduct = async (e) => {
    e.preventDefault();

    // Validate price / quantity before any upload or DB write.
    const parsedPrice = parseFloat(formData.user_price);
    const parsedQuantity = parseFloat(formData.quantity);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        alert("Please enter a valid selling price greater than 0.");
        return;
    }
    if (!Number.isFinite(parsedQuantity) || parsedQuantity <= 0) {
        alert("Please enter a valid quantity greater than 0.");
        return;
    }

    if (!editingProduct && (!photo1 || !photo2)) {
        alert("Please upload 2 photos.");
        return;
    }
    
    setIsPublishing(true);
    try {
        let url1 = preview1;
        let url2 = preview2;

        if (photo1) url1 = await uploadPhoto(photo1);
        if (photo2) url2 = await uploadPhoto(photo2);

        // Geocode the product address
        let pLat = editingProduct?.latitude || profile?.latitude || null;
        let pLng = editingProduct?.longitude || profile?.longitude || null;
        
        if (formData.address && formData.address !== (editingProduct?.address || profile?.address)) {
            try {
                if (window.google && window.google.maps && window.google.maps.Geocoder) {
                    const geocoder = new window.google.maps.Geocoder();
                    const result = await new Promise((resolve) => {
                        geocoder.geocode({ address: formData.address }, (res, status) => {
                            if (status === 'OK' && res[0]) resolve(res[0].geometry.location);
                            else resolve(null);
                        });
                    });
                    if (result) {
                        pLat = result.lat();
                        pLng = result.lng();
                    }
                } else {
                    const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
                    if (apiKey) {
                        const res = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(formData.address)}&key=${apiKey}`);
                        const data = await res.json();
                        if (data.results?.[0]) {
                            pLat = data.results[0].geometry.location.lat;
                            pLng = data.results[0].geometry.location.lng;
                        }
                    }
                }
            } catch (err) {
                console.error("Geocoding failed, using profile fallback:", err);
            }
        }

        // Final safety fallback: If geocoding failed and profile had no location either
        if (!pLat || !pLng) {
            pLat = profile?.latitude;
            pLng = profile?.longitude;
        }

        // Canonical storage basis: quantity in kg, price in rupees per kg.
        // The form lets the farmer think in quintals (10 quintal at
        // Rs 2500/quintal); convert here so order maths, stock checks and
        // price sorting never mix bases. Editing a legacy quintal row
        // converts it the same way, which self-heals old listings.
        const isQuintal = formData.unit === 'quintal';
        const productData = {
            ...formData,
            unit: 'kg',
            farmer_id: user.id,
            user_price: isQuintal ? Math.round((parsedPrice / 100) * 10000) / 10000 : parsedPrice,
            quantity: isQuintal ? parsedQuantity * 100 : parsedQuantity,
            image_url_1: url1,
            image_url_2: url2,
            gov_price: 0,
            latitude: pLat,
            longitude: pLng
        };

        if (editingProduct) {
            // Never let the client reassign ownership: farmer_id stays out
            // of the update payload, and the update is scoped to the owner.
            const { farmer_id: _farmerId, ...updateData } = productData;
            const { error } = await supabase.from('products').update(updateData).eq('id', editingProduct.id).eq('farmer_id', user.id);
            if (error) throw error;
            setListingSuccessMsg("Crop Updated Successfully! 🚜✨");
            setShowListingSuccess(true);
        } else {
            const { error } = await supabase.from('products').insert([productData]);
            if (error) throw error;
            setListingSuccessMsg("Your harvest is LIVE in the marketplace! 🌾✨");
            setShowListingSuccess(true);
        }
        
        setShowAddModal(false);
        resetForm();
        fetchMyProducts();
    } catch (err) {
        alert(err.message);
    } finally {
        setIsPublishing(false);
    }
  };

  const resetForm = () => {
    setFormData({ name: '', quantity: '', unit: 'kg', user_price: '', description: '', category: 'Vegetables', address: profile?.address || '' });
    setPhoto1(null); setPhoto2(null);
    setPreview1(null); setPreview2(null);
    setEditingProduct(null);
  };

  const handleEditProduct = (product) => {
    setEditingProduct(product);
    setFormData({
      name: product.name,
      quantity: product.quantity,
      unit: product.unit,
      user_price: product.user_price,
      description: product.description || '',
      category: product.category || 'Vegetables',
      address: product.address || ''
    });
    setPreview1(product.image_url_1);
    setPreview2(product.image_url_2);
    setShowAddModal(true);
  };

  const handleDeleteProduct = async () => {
    if (!productToDelete) return;

    setIsDeleting(true);
    try {
        // Refuse while any non-cancelled / non-declined order references it.
        const { data: activeOrders, error: ordersError } = await supabase
            .from('orders')
            .select('id')
            .eq('product_id', productToDelete.id)
            .not('status', 'in', '(cancelled,declined)')
            .limit(1);

        if (ordersError) throw ordersError;
        if (activeOrders && activeOrders.length > 0) {
            throw new Error("Cannot delete this product because there are active orders for it. 📦 Please fulfill or cancel those orders first.");
        }

        const { error } = await supabase.from('products').delete().eq('id', productToDelete.id).eq('farmer_id', user.id);
        
        if (error) {
            // Detailed error handling for foreign key constraint (if product has orders)
            if (error.code === '23503') {
                throw new Error("Cannot delete this product because there are active orders for it. 📦 Please fulfill or cancel those orders first.");
            }
            throw error;
        }

        // Successfully deleted from Supabase
        setProducts(prev => prev.filter(p => p.id !== productToDelete.id));
        setShowDeleteModal(false);
        setProductToDelete(null);
        setListingSuccessMsg("Crop permanently removed from market! 🚜💨");
        setShowListingSuccess(true);
    } catch (err) {
        console.error("Delete failed:", err);
        setListingSuccessMsg("🚜 Error: " + err.message);
        setShowListingSuccess(true);
    } finally {
        setIsDeleting(false);
    }
  };

  const openDeleteModal = (product) => {
    setProductToDelete(product);
    setShowDeleteModal(true);
  };

  // Stage 6: clicking Ship opens the transporter booking flow. The
  // self-delivery fallback below keeps the live Stage 0 /ship-order path
  // byte-identical, so it never breaks.
  const handleShipOrder = async (orderId) => {
    if (!orderId) return;
    setShipOrderId(orderId);
    setShipSelected('');
    setShipQuote(null);
    setShipWindowStart('');
    setShipWindowEnd('');
    setShipError('');
    setShipBookedId(null);
    setShipLoading(true);
    try {
        const res = await listTransporters();
        setShipTransporters(res.transporters || res.data || (Array.isArray(res) ? res : []));
    } catch (err) {
        setShipError(err.message || 'Could not load transporters.');
        setShipTransporters([]);
    } finally {
        setShipLoading(false);
    }
  };

  const handleShipWithoutTransporter = async (orderId) => {
    if (!orderId) return;

    setProcessingOrders(prev => ({ ...prev, [orderId]: true }));
    try {
        // Shipping is owned by the escrow backend, which only allows
        // PAID -> SHIPPED for the order's own farmer.
        await escrowFetch('/ship-order', {
            method: 'POST',
            body: { order_id: orderId }
        });

        setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: 'SHIPPED' } : o));
        fetchMyOrders();
    } catch (err) {
        console.error("Ship order failed:", err);
        alert("⚠️ " + err.message);
    } finally {
        setProcessingOrders(prev => ({ ...prev, [orderId]: false }));
    }
  };

  const handleGetQuote = async () => {
    if (!shipOrderId || !shipSelected) return;
    setShipQuoteLoading(true);
    setShipError('');
    try {
        const res = await quoteShipment({ order_id: shipOrderId, transporter_id: shipSelected });
        setShipQuote(res);
    } catch (err) {
        setShipError(err.message || 'Could not get a quote.');
        setShipQuote(null);
    } finally {
        setShipQuoteLoading(false);
    }
  };

  const handleBookShipment = async () => {
    if (!shipOrderId || !shipSelected || !shipQuote) return;
    if (!shipWindowStart || !shipWindowEnd) {
        setShipError('Enter a delivery window (start and end).');
        return;
    }
    if (new Date(shipWindowEnd) < new Date(shipWindowStart)) {
        setShipError('The delivery window end must be on or after the start.');
        return;
    }
    setShipBooking(true);
    setShipError('');
    try {
        const res = await createShipment({
            order_id: shipOrderId,
            transporter_id: shipSelected,
            price_paise: shipQuote.price_paise,
            delivery_window_start: new Date(shipWindowStart).toISOString(),
            delivery_window_end: new Date(shipWindowEnd).toISOString(),
        });
        const shipment = res.shipment || res;
        setShipBookedId(shipment?.id || null);
        setOrders(prev => prev.map(o => o.id === shipOrderId ? { ...o, status: 'SHIPPED' } : o));
        fetchMyOrders();
    } catch (err) {
        setShipError(err.message || 'Could not book the shipment.');
    } finally {
        setShipBooking(false);
    }
  };

  const handleUpdateOrderStatus = async (orderId, newStatus) => {
    if (!orderId || !newStatus) return;

    setProcessingOrders(prev => ({ ...prev, [orderId]: true }));
    try {
        // Order status (incl. stock decrement + transition rules) is owned
        // by the escrow backend, which applies it atomically and enforces
        // the allowed-transition map for the authenticated farmer.
        // escrowFetch throws (with the backend's error message) on rejection.
        await escrowFetch('/update-status', {
            method: 'POST',
            body: { orderId, newStatus }
        });

        // UI Update
        setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: newStatus } : o));

        // Data Refresh
        fetchMyOrders();
        fetchMyProducts();

    } catch (err) {
        console.error("Status update failed:", err);
        alert("⚠️ " + err.message);
    } finally {
        setProcessingOrders(prev => ({ ...prev, [orderId]: false }));
    }
  };

  const renderStats = () => {
    const totalEarnings = orders.filter(o => o.status === 'DELIVERED' || o.status === 'COMPLETED').reduce((acc, curr) => acc + curr.total_price, 0);
    const stats = [
        { label: 'Total Earnings', value: `₹${totalEarnings || '0'}`, icon: '💰', trend: 'Lifetime income' },
        { label: 'Active Listings', value: products.length.toString(), icon: '🌾', trend: 'Live products' },
        { label: 'Pending Orders', value: orders.filter(o => o.status === 'PENDING').length.toString(), icon: '📦', trend: 'New orders' },
    ];

    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-10">
          {stats.map((stat, i) => (
            <div key={i} className="bg-white p-6 rounded-2xl shadow-sm border border-transparent hover:border-green-fresh transition-all group">
              <span className="text-2xl mb-4 block">{stat.icon}</span>
              <p className="text-xs text-gray-600 font-bold uppercase tracking-wider mb-1">{stat.label}</p>
              <h3 className="text-2xl font-black text-green-deep mb-2">{stat.value}</h3>
              <span className="text-xs text-green-mid font-bold">{stat.trend}</span>
            </div>
          ))}
        </div>
    );
  };

  const renderContent = () => {
    switch (activeTab) {
      case 'Dashboard':
        return (
          <>
            {renderStats()}
            {products.length > 0 && (
              <section className="bg-white rounded-3xl p-8 shadow-sm border border-cream-dark">
                <h2 className="font-playfair text-xl font-bold text-green-deep mb-6">Mandi Bhaav</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {[...new Set(products.map((p) => p.name))].map((crop) => (
                    <MandiPriceCard key={crop} commodity={crop} />
                  ))}
                </div>
                <div className="mt-6">
                  <NetEarnings commodity={products[0].name} quantity={products[0].quantity} unit={products[0].unit} />
                </div>
              </section>
            )}
            <section className="bg-white rounded-3xl p-8 shadow-sm border border-cream-dark">
                <h2 className="font-playfair text-xl font-bold text-green-deep mb-6">Farmer Activity</h2>
                <div className="space-y-4">
                    {orders.slice(0, 3).map(order => (
                        <div key={order.id} className="flex items-center justify-between p-4 bg-cream/20 rounded-2xl border border-cream-dark">
                            <div className="flex items-center gap-4">
                                <span className="text-xl">💰</span>
                                <div>
                                    <p className="text-sm font-bold text-green-deep">Received order for {order.product?.name}</p>
                                    <p className="text-[10px] text-gray-600 uppercase font-black">{new Date(order.created_at).toLocaleDateString()}</p>
                                </div>
                            </div>
                            <span className="bg-amber/20 text-amber px-3 py-1 rounded-full text-[10px] font-black uppercase">{order.status}</span>
                        </div>
                    ))}
                    {orders.length === 0 && <p className="text-center py-20 text-gray-600 italic">No activity yet. Your fields are quiet!</p>}
                </div>
            </section>
          </>
        );
      case 'My Products':
        return (
            <div className="space-y-6">
                <div className="flex justify-between items-center">
                    <h2 className="font-playfair text-2xl font-bold text-green-deep">My Harvest</h2>
                    <button onClick={() => setShowAddModal(true)} className="bg-green-deep text-white px-6 py-2 rounded-xl font-bold">+ List New Crop</button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {products.map(p => (
                        <div key={p.id} className="bg-white rounded-2xl overflow-hidden shadow-sm border border-cream-dark hover:shadow-xl transition-all group">
                             <div className="h-56 bg-cream overflow-hidden relative group/img cursor-zoom-in" role="button" tabIndex={0} aria-label={`View photos of ${p.name}`} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setLightbox({ show: true, images: [p.image_url_1, p.image_url_2].filter(Boolean), index: 0, productName: p.name }); } }} onClick={() => setLightbox({ show: true, images: [p.image_url_1, p.image_url_2].filter(Boolean), index: 0, productName: p.name })}>
                                 <img src={p.image_url_1} className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700" alt={p.name} />
                                 {p.image_url_2 && (
                                     <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-1.5 bg-black/20 backdrop-blur-md px-3 py-1.5 rounded-full ring-1 ring-white/20">
                                         <div className="w-1.5 h-1.5 rounded-full bg-white shadow-sm"></div>
                                         <div className="w-1.5 h-1.5 rounded-full bg-white/40 shadow-sm"></div>
                                     </div>
                                 )}
                                 <div className="absolute top-4 right-4 bg-green-deep/90 backdrop-blur px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider text-white shadow-lg ring-1 ring-white/20">
                                     {p.category}
                                  </div>
                                  <div className="absolute inset-0 bg-black/20 opacity-0 group-hover/img:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-black uppercase tracking-[0.2em] backdrop-grayscale-[0.5]">
                                      View Photos 🔍
                                  </div>
                             </div>
                            <div className="p-5 text-left">
                                <h3 className="font-bold text-green-deep text-lg mb-1">{p.name}</h3>
                                <div className="flex justify-between items-baseline">
                                    <p className="text-xl font-black text-green-deep">₹{p.user_price}<span className="text-xs font-medium text-gray-600">/{p.unit}</span></p>
                                    <p className="text-[10px] font-black text-green-mid uppercase">{p.quantity} {p.unit} available</p>
                                </div>
                                <div className="text-[10px] font-black text-amber uppercase mt-2 flex items-center gap-1">
                                    <span className="text-xs">📍</span> {p.address || 'Field Location'}
                                </div>
                                
                                <div className="mt-4 pt-4 border-t border-cream-dark flex gap-3">
                                    <button 
                                        onClick={() => handleEditProduct(p)}
                                        className="flex-1 bg-green-fresh/10 text-green-fresh py-2 rounded-xl text-[10px] font-black uppercase hover:bg-green-fresh hover:text-white transition-all flex items-center justify-center gap-1"
                                    >
                                        <span>✏</span> Edit
                                    </button>
                                    <button 
                                        onClick={() => openDeleteModal(p)}
                                        className="flex-1 bg-red-400/10 text-red-400 py-2 rounded-xl text-[10px] font-black uppercase hover:bg-red-400 hover:text-white transition-all flex items-center justify-center gap-1"
                                    >
                                        <span>🗑</span> Delete
                                    </button>
                                </div>

                                <div className="mt-3 flex justify-between items-center opacity-40">
                                    <span className="text-[10px] font-black text-green-mid uppercase">Live in Market</span>
                                    <span className="text-[10px] font-bold text-gray-600">ID: {p.id.slice(0, 8)}</span>
                                </div>
                            </div>
                        </div>
                    ))}
                    {products.length === 0 && (
                        <div className="col-span-full py-20 text-center border-4 border-dashed border-cream-dark rounded-[48px]">
                            <p className="text-gray-600 font-bold italic mb-4 text-xl">Your field is empty...</p>
                            <button onClick={() => setShowAddModal(true)} className="bg-amber text-green-deep px-8 py-3 rounded-2xl font-black text-sm shadow-xl hover:scale-105 active:scale-95 transition-all uppercase tracking-widest">+ List First Product</button>
                        </div>
                    )}
                </div>
            </div>
        );
      case 'Crop Passports':
        return (
            <div className="space-y-6">
                <div className="flex justify-between items-center">
                    <h2 className="font-playfair text-2xl font-bold text-green-deep">Crop passports</h2>
                    {passportableProducts.length > 0 && (
                        <button onClick={() => setShowPassportForm(!showPassportForm)} className="bg-green-deep text-white px-6 py-2 rounded-xl font-bold">
                            {showPassportForm ? 'Cancel' : '+ Create Passport'}
                        </button>
                    )}
                </div>

                <section className="bg-white rounded-3xl p-8 shadow-sm border border-cream-dark">
                    <h3 className="font-playfair text-xl font-bold text-green-deep mb-4">Your track record</h3>
                    {!passportStats ? (
                        <p className="text-gray-500 font-medium">No orders yet — stats appear after your first delivery.</p>
                    ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                            <div>
                                <p className="text-xs text-gray-600 font-bold uppercase tracking-wider mb-1">Deliveries</p>
                                <p className="text-2xl font-black text-green-deep">{passportStats.deliveries ?? 0}</p>
                            </div>
                            <div>
                                <p className="text-xs text-gray-600 font-bold uppercase tracking-wider mb-1">On-time rate</p>
                                <p className="text-2xl font-black text-green-deep">{formatPassportRate(passportStats.on_time_rate)}</p>
                            </div>
                            <div>
                                <p className="text-xs text-gray-600 font-bold uppercase tracking-wider mb-1">Refund rate (share of paid orders refunded)</p>
                                <p className="text-2xl font-black text-green-deep">{formatPassportRate(passportStats.dispute_rate)}</p>
                            </div>
                        </div>
                    )}
                </section>

                {showPassportForm && (
                    <section className="bg-white rounded-3xl p-8 shadow-sm border border-cream-dark">
                        <h3 className="font-playfair text-xl font-bold text-green-deep mb-6">New crop passport</h3>
                        <form onSubmit={handleCreatePassport} className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="md:col-span-2">
                                <label className="text-xs font-bold uppercase text-gray-600" htmlFor="product">Product</label>
                                <select id="product" required className="w-full bg-cream rounded-xl p-4 mt-1 font-bold" value={passportForm.product_id} onChange={e => setPassportForm({ ...passportForm, product_id: e.target.value })}>
                                    <option value="">Select a product...</option>
                                    {passportableProducts.map(p => (
                                        <option key={p.id} value={p.id}>{p.name}</option>
                                    ))}
                                </select>
                            </div>
                            <div><label className="text-xs font-bold uppercase text-gray-600" htmlFor="crop">Crop</label><input id="crop" required className="w-full bg-cream rounded-xl p-4 mt-1" placeholder="Wheat..." value={passportForm.crop} onChange={e => setPassportForm({ ...passportForm, crop: e.target.value })} /></div>
                            <div><label className="text-xs font-bold uppercase text-gray-600" htmlFor="variety">Variety</label><input id="variety" className="w-full bg-cream rounded-xl p-4 mt-1" placeholder="Basmati..." value={passportForm.variety} onChange={e => setPassportForm({ ...passportForm, variety: e.target.value })} /></div>
                            <div><label className="text-xs font-bold uppercase text-gray-600" htmlFor="quantity">Quantity</label><input id="quantity" required type="number" min="0.01" step="0.01" className="w-full bg-cream rounded-xl p-4 mt-1" value={passportForm.quantity} onChange={e => setPassportForm({ ...passportForm, quantity: e.target.value })} /></div>
                            <div><label className="text-xs font-bold uppercase text-gray-600" htmlFor="unit">Unit</label><select id="unit" className="w-full bg-cream rounded-xl p-4 mt-1 font-bold" value={passportForm.unit} onChange={e => setPassportForm({ ...passportForm, unit: e.target.value })}><option>kg</option><option>quintal</option></select></div>
                            <div><label className="text-xs font-bold uppercase text-gray-600" htmlFor="harvest-date">Harvest date</label><input id="harvest-date" required type="date" className="w-full bg-cream rounded-xl p-4 mt-1" value={passportForm.harvest_date} onChange={e => setPassportForm({ ...passportForm, harvest_date: e.target.value })} /></div>
                            <div>
                                <label className="text-xs font-bold uppercase text-gray-600" htmlFor="quality-grade">Quality grade</label>
                                <select id="quality-grade" className="w-full bg-cream rounded-xl p-4 mt-1 font-bold" value={passportForm.quality_grade} onChange={e => setPassportForm({ ...passportForm, quality_grade: e.target.value })}>
                                    <option value="A">A</option>
                                    <option value="B">B</option>
                                    <option value="C">C</option>
                                    <option value="ungraded">Ungraded</option>
                                </select>
                            </div>
                            <div className="md:col-span-2">
                                <label className="text-xs font-bold uppercase text-gray-600" htmlFor="photos">Photos (up to 5)</label>
                                <input id="photos" type="file" multiple accept="image/*" className="w-full bg-cream rounded-xl p-4 mt-1" onChange={e => setPassportPhotos(Array.from(e.target.files || []).slice(0, 5))} />
                                {passportPhotos.length > 0 && <p className="text-xs text-gray-500 mt-2">{passportPhotos.length} photo{passportPhotos.length > 1 ? 's' : ''} selected</p>}
                            </div>
                            {passportFormError && <p aria-live="polite" className="md:col-span-2 text-sm text-red-600">{passportFormError}</p>}
                            <button type="submit" disabled={passportSaving} className="md:col-span-2 bg-green-fresh text-white font-black py-4 rounded-xl disabled:opacity-50">
                                {passportSaving ? 'Creating...' : 'Create Passport'}
                            </button>
                        </form>
                    </section>
                )}

                {passportsLoading ? (
                    <p className="text-center py-10 text-gray-600 italic">Loading your passports...</p>
                ) : passportError ? (
                    <p aria-live="polite" className="text-center py-10 text-red-600">{passportError}</p>
                ) : passports.length === 0 ? (
                    <div className="py-20 text-center border-4 border-dashed border-cream-dark rounded-[48px]">
                        <p className="text-gray-600 font-bold italic mb-4 text-xl">No crop passports yet.</p>
                        <p className="text-gray-600 text-sm">Create one for a product to show buyers where their food comes from.</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {passports.map((lot) => (
                            <CropPassportCard key={lot.id || lot.product_id || lot.crop} lot={lot} />
                        ))}
                    </div>
                )}
            </div>
        );
      case 'Orders':
        return (
            <div className="bg-white rounded-3xl shadow-sm border border-cream-dark overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-left">
                        <thead className="bg-cream/50 text-[10px] font-black uppercase text-gray-600">
                            <tr>
                                <th className="p-6">Product</th>
                                <th className="p-6">Buyer</th>
                                <th className="p-6">Total</th>
                                <th className="p-6">Status</th>
                                <th className="p-6">Action</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-cream-dark">
                            {orders.map(order => (
                                <tr key={order.id} className="hover:bg-cream/5 transition-colors">
                                    <td className="p-6">
                                        <p className="text-sm font-black text-green-deep">{order.product?.name}</p>
                                        <p className="text-[10px] text-gray-600 font-bold uppercase mt-0.5">Order Quantity: <span className="text-amber">{order.quantity} {order.unit_at_order || order.product?.unit}</span></p>
                                    </td>
                                    <td className="p-6">
                                        <div className="flex flex-col gap-1">
                                            <p className="text-sm font-bold text-green-deep uppercase tracking-tighter">👤 {order.buyer_name || 'Buyer'}</p>
                                            <div className="flex flex-col">
                                                <p className="text-[10px] text-gray-600 font-bold uppercase">🏠 TO: {order.delivery_address || 'Profile Location'}</p>
                                                <p className="text-[10px] text-green-fresh font-black tracking-widest mt-0.5">📞 {order.buyer_phone || 'No Phone'}</p>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="p-6">
                                        <p className="text-sm font-black text-green-deep">₹{order.total_price}</p>
                                        <p className="text-[9px] text-gray-300 font-black uppercase mt-1">{new Date(order.created_at).toLocaleDateString()}</p>
                                    </td>
                                    <td className="p-6">
                                        <div className="flex flex-col items-start gap-1">
                                            <span className={`px-3 py-1 rounded-full text-[9px] font-black uppercase ${
                                                (order.status === 'PENDING' || order.status === 'CREATED' || order.status === 'PAID') ? 'bg-amber/20 text-amber' : 
                                                order.status === 'CONFIRMED' ? 'bg-green-deep text-amber border border-amber/10 shadow-sm' : 
                                                (order.status === 'DELIVERED' || order.status === 'COMPLETED') ? 'bg-green-fresh text-white shadow-md' : 
                                                order.status === 'DECLINED' ? 'bg-red-500/20 text-red-600' :
                                                order.status === 'SHIPPED' ? 'bg-blue-100 text-blue-600' :
                                                'bg-green-fresh/20 text-green-fresh'
                                            }`}>
                                                {(order.status === 'PENDING' || order.status === 'CREATED') ? 'New Request' : 
                                                 order.status === 'PAID' ? 'Payment Verified' :
                                                 (order.status === 'DELIVERED' || order.status === 'COMPLETED') ? 'Order Completed' : 
                                                 order.status === 'DECLINED' ? 'Request Rejected' :
                                                 order.status}
                                            </span>
                                        </div>
                                    </td>
                                    <td className="p-6">
                                        <div className="flex gap-2">
                                            {(order.status === 'PENDING' || order.status === 'CREATED') && (
                                                <>
                                                    <button 
                                                        onClick={() => handleUpdateOrderStatus(order.id, 'CONFIRMED')} 
                                                        className="bg-green-deep text-[9px] uppercase font-black px-4 py-2 rounded-xl text-amber shadow-lg hover:scale-105 active:scale-95 transition-all flex items-center gap-1 border border-amber/20"
                                                    >
                                                        <span>✅</span> Approve
                                                    </button>
                                                    <button 
                                                        onClick={() => handleUpdateOrderStatus(order.id, 'DECLINED')} 
                                                        className="bg-red-50/50 text-[9px] uppercase font-black px-4 py-2 rounded-xl text-red-600 shadow-md hover:bg-red-100 active:scale-95 transition-all flex items-center gap-1 border border-red-200"
                                                    >
                                                        <span>❌</span> Decline
                                                    </button>
                                                </>
                                            )}
                                            {order.status === 'CONFIRMED' && (
                                                <span className="text-[10px] font-black text-amber uppercase italic flex items-center gap-1 opacity-70">
                                                    <span>⏳</span> Waiting for Payment...
                                                </span>
                                            )}
                                            {order.status === 'PAID' && (
                                                <button
                                                    onClick={() => handleShipOrder(order.id)}
                                                    disabled={processingOrders[order.id]}
                                                    className="bg-blue-600 text-[9px] uppercase font-black px-4 py-2 rounded-xl text-white shadow-lg hover:scale-105 active:scale-95 transition-all flex items-center gap-1 disabled:opacity-50"
                                                >
                                                    <span>🚚</span> {processingOrders[order.id] ? 'Shipping...' : 'Mark Shipped'}
                                                </button>
                                            )}
                                            {(order.status === 'DELIVERED' || order.status === 'COMPLETED') && (
                                                <span className="text-[10px] font-black text-green-fresh uppercase italic flex items-center gap-1">
                                                    <span>💎</span> Paid & Completed
                                                </span>
                                            )}
                                            {order.status === 'DECLINED' && (
                                                <span className="text-[10px] font-black text-red-400 uppercase italic">
                                                    Order Rejected
                                                </span>
                                            )}
                                            {orderDisputes[order.id] ? (
                                                <Link to={`/disputes/${orderDisputes[order.id]}`} className="block mt-2 text-[10px] font-black uppercase text-amber hover:underline">
                                                    View dispute →
                                                </Link>
                                            ) : ['PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED'].includes(order.status) && (
                                                <Link to={`/disputes?order=${encodeURIComponent(order.id)}`} className="block mt-2 text-[10px] font-black uppercase text-amber hover:underline">
                                                    File a dispute
                                                </Link>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                            {orders.length === 0 && (
                                <tr><td colSpan="5" className="p-20 text-center text-gray-600 italic">No sales yet.</td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        );
      case 'Analytics': {
          const deliveredOrders = orders.filter(o => o.status === 'DELIVERED');
          const totalRevenue = deliveredOrders.reduce((acc, curr) => acc + curr.total_price, 0);
          const fulfilledVolume = deliveredOrders.reduce((acc, curr) => acc + curr.quantity, 0);
          const avgOrderValue = deliveredOrders.length > 0 ? Math.round(totalRevenue / deliveredOrders.length) : 0;
          const rejectionRate = orders.length > 0 ? Math.round((orders.filter(o => o.status === 'DECLINED').length / orders.length) * 100) : 0;

          // Simple grouping for crop breakdown
          const cropStats = {};
          deliveredOrders.forEach(o => {
              const name = o.product?.name || 'Unknown';
              cropStats[name] = (cropStats[name] || 0) + o.total_price;
          });

          return (
              <div className="space-y-8">
                  {/* Top Level KPIs */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                      <div className="bg-white p-8 rounded-[32px] shadow-sm border border-cream-dark group hover:border-green-fresh transition-all">
                          <p className="text-[10px] font-black uppercase text-gray-600 tracking-widest mb-2">Net Sales</p>
                          <h3 className="text-4xl font-black text-green-deep">₹{totalRevenue}</h3>
                          <div className="mt-4 flex items-center gap-2">
                              <span className="text-green-fresh font-black text-xs">↑ 12%</span>
                              <span className="text-[10px] font-bold text-gray-300 uppercase">vs last month</span>
                          </div>
                      </div>
                      <div className="bg-white p-8 rounded-[32px] shadow-sm border border-cream-dark group hover:border-amber transition-all">
                          <p className="text-[10px] font-black uppercase text-gray-600 tracking-widest mb-2">Avg Order</p>
                          <h3 className="text-4xl font-black text-green-deep">₹{avgOrderValue}</h3>
                          <div className="mt-4 flex items-center gap-2">
                              <span className="text-amber font-black text-xs">⭐ High Value</span>
                              <span className="text-[10px] font-bold text-gray-300 uppercase">Per Transaction</span>
                          </div>
                      </div>
                      <div className="bg-white p-8 rounded-[32px] shadow-sm border border-cream-dark group hover:border-red-400 transition-all">
                          <p className="text-[10px] font-black uppercase text-gray-600 tracking-widest mb-2">Inquiry Lost</p>
                          <h3 className="text-4xl font-black text-red-400">{rejectionRate}%</h3>
                          <div className="mt-4 flex items-center gap-2">
                              <span className="text-[10px] font-bold text-gray-300 uppercase">Rejection benchmark</span>
                          </div>
                      </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                      {/* Revenue Visualization (CSS Bars) */}
                      <div className="bg-white p-10 rounded-[40px] shadow-sm border border-cream-dark">
                          <div className="flex justify-between items-center mb-10">
                              <h3 className="font-playfair text-xl font-bold text-green-deep">Sales Intensity</h3>
                              <span className="text-[10px] font-black uppercase text-gray-300">Last 7 Days</span>
                          </div>
                          <div className="flex items-end justify-between gap-2 h-40">
                              {[40, 70, 45, 90, 65, 30, 85].map((h, i) => (
                                  <div key={i} className="flex-1 flex flex-col items-center gap-3 group px-1">
                                      <div className="w-full bg-cream rounded-full relative overflow-hidden h-full">
                                          <div 
                                            className="absolute bottom-0 left-0 right-0 bg-green-fresh group-hover:bg-amber transition-all rounded-full"
                                            style={{ height: `${h}%` }}
                                          ></div>
                                      </div>
                                      <span className="text-[8px] font-black uppercase text-gray-600">Day {i+1}</span>
                                  </div>
                              ))}
                          </div>
                      </div>

                      {/* Best Sellers */}
                      <div className="bg-white p-10 rounded-[40px] shadow-sm border border-cream-dark">
                          <h3 className="font-playfair text-xl font-bold text-green-deep mb-8">Crop Revenue Split</h3>
                          <div className="space-y-6">
                              {Object.entries(cropStats).length > 0 ? Object.entries(cropStats).map(([name, revenue], i) => (
                                  <div key={i} className="space-y-2">
                                      <div className="flex justify-between items-center">
                                          <span className="text-[10px] font-black uppercase text-green-deep">{name}</span>
                                          <span className="text-[10px] font-black text-amber">₹{revenue}</span>
                                      </div>
                                      <div className="w-full h-1.5 bg-cream rounded-full overflow-hidden">
                                          <div 
                                              className="h-full bg-green-deep rounded-full"
                                              style={{ width: `${Math.min(100, (revenue/totalRevenue)*100)}%` }}
                                          ></div>
                                      </div>
                                  </div>
                              )) : (
                                  <div className="py-20 text-center opacity-30 italic text-sm">No sales data recorded for breakdown.</div>
                              )}
                          </div>
                      </div>
                  </div>

                  {/* Harvest Performance Table */}
                  <div className="bg-green-deep rounded-[40px] p-10 text-white relative overflow-hidden">
                      <div className="absolute top-0 right-0 w-64 h-64 bg-white/5 rounded-full -mr-20 -mt-20 blur-3xl"></div>
                      <div className="relative z-10 flex flex-col md:flex-row justify-between items-center gap-8">
                          <div>
                              <h3 className="text-3xl font-playfair font-black mb-2">Efficiency Rating</h3>
                              <p className="text-white/60 text-sm font-medium">You have fulfilled <span className="text-amber font-black">{fulfilledVolume} {profile?.unit || 'KG'}</span> this month!</p>
                          </div>
                          <div className="flex gap-4">
                              <div className="text-center p-6 bg-white/10 rounded-3xl border border-white/10">
                                  <p className="text-[10px] font-bold uppercase tracking-widest opacity-60 mb-1">Growth</p>
                                  <p className="text-2xl font-black text-amber">+18%</p>
                              </div>
                              <div className="text-center p-6 bg-white/10 rounded-3xl border border-white/10">
                                  <p className="text-[10px] font-bold uppercase tracking-widest opacity-60 mb-1">Impact</p>
                                  <p className="text-2xl font-black text-green-fresh">High</p>
                              </div>
                          </div>
                      </div>
                  </div>
              </div>
          );
      }
      case 'Settings':
        return (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
                {/* Profile Card */}
                <div className="lg:col-span-1 bg-white rounded-[40px] p-8 shadow-sm border border-cream-dark text-center flex flex-col items-center">
                    <div className="relative group mb-6">
                        <div className="w-32 h-32 rounded-full bg-cream border-4 border-green-fresh ring-4 ring-green-fresh/10 flex items-center justify-center overflow-hidden shadow-2xl transition-all group-hover:scale-105">
                             {profile?.photo_url ? (
                                 <img src={profile.photo_url} className="w-full h-full object-cover" />
                             ) : (
                                 <span className="text-4xl font-black text-green-deep opacity-20">{profile?.first_name?.charAt(0)}</span>
                             )}
                        </div>
                        <label className="absolute bottom-0 right-0 bg-green-deep text-white w-10 h-10 rounded-full flex items-center justify-center shadow-lg border-4 border-white cursor-pointer hover:bg-green-fresh transition-all">
                             📸
                             <input type="file" className="hidden" onChange={async (e) => {
                                 const file = e.target.files[0];
                                 if (file) {
                                     const validationError = validateImageFile(file);
                                     if (validationError) { alert(validationError); return; }
                                     try {
                                         const publicUrl = await uploadImage(file, 'profile');
                                         await supabase.from('profiles').update({ photo_url: publicUrl }).eq('id', user.id);
                                         window.location.reload();
                                     } catch (err) { alert(err.message); }
                                 }
                             }} />
                        </label>
                    </div>
                    <h3 className="text-2xl font-black text-green-deep font-playfair">{profile?.first_name} {profile?.last_name}</h3>
                    
                    <div className="w-full mt-10 space-y-4 border-t border-cream-dark pt-8 text-left">
                        <div className="flex justify-between items-center bg-cream/30 p-3 rounded-xl border border-cream-dark/50">
                            <div>
                                <p className="text-[10px] font-black uppercase text-gray-600">Farm Location</p>
                                <p className="text-sm font-bold text-green-fresh">{profile?.latitude ? '📍 Geo-Tagged' : '⚠ Missing Geotag'}</p>
                            </div>
                            <button onClick={() => setShowLocationModal(true)} className="text-xs font-black uppercase text-amber hover:underline">Update</button>
                        </div>
                        <div className="flex justify-between items-center bg-cream/30 p-3 rounded-xl border border-cream-dark/50">
                            <div>
                                <p className="text-[10px] font-black uppercase text-gray-600">Public Contact</p>
                                <p className={`text-sm font-bold ${profile?.phone_number ? 'text-green-fresh' : 'text-red-400 animate-pulse'}`}>
                                    {profile?.phone_number ? `📞 ${profile.phone_number}` : '⚠ Missing Phone'}
                                </p>
                            </div>
                            <button onClick={() => setActiveTab('Settings')} className="text-xs font-black uppercase text-amber hover:underline">Settings</button>
                        </div>
                    </div>
                </div>

                {/* Edit Section */}
                <div className="lg:col-span-2 bg-white rounded-[40px] p-10 shadow-sm border border-cream-dark">
                    <h3 className="text-xl font-bold text-green-deep mb-8 font-playfair">Farmer Dossier</h3>
                    <form className="space-y-6" onSubmit={async (e) => {
                        e.preventDefault();
                        const formData = new FormData(e.target);
                        const address = formData.get('address')?.trim();

                        if (!address) {
                            alert("🚜 Action Required: Please provide your Farm/Home address to list your harvest.");
                            return;
                        }

                        const updates = {
                            first_name: formData.get('first_name'),
                            last_name: formData.get('last_name'),
                            phone_number: formData.get('phone_number'),
                            address: address,
                        };
                        try {
                            const { error } = await supabase.from('profiles').update(updates).eq('id', user.id);
                            if (error) throw error;
                            alert("Harvest profile updated! ✨");
                            window.location.reload();
                        } catch (err) { alert(err.message); }
                    }}>
                        <div className="grid grid-cols-2 gap-6">
                            <div className="space-y-1.5 text-left">
                                <label className="text-[10px] font-black uppercase text-gray-600 ml-1 tracking-widest" htmlFor="first-name">First Name</label>
                                <input id="first-name" name="first_name" defaultValue={profile?.first_name} className="w-full bg-cream/50 border border-transparent focus:border-green-fresh focus:bg-white px-5 py-3 rounded-2xl outline-none transition-all font-bold" />
                            </div>
                            <div className="space-y-1.5 text-left">
                                <label className="text-[10px] font-black uppercase text-gray-600 ml-1 tracking-widest" htmlFor="last-name">Last Name</label>
                                <input id="last-name" name="last_name" defaultValue={profile?.last_name} className="w-full bg-cream/50 border border-transparent focus:border-green-fresh focus:bg-white px-5 py-3 rounded-2xl outline-none transition-all font-bold" />
                            </div>
                        </div>
                        <div className="space-y-1.5 text-left">
                             <label className="text-[10px] font-black uppercase text-gray-600 ml-1 tracking-widest" htmlFor="business-phone">Business Phone Number</label>
                             <div className="flex gap-2">
                                <span className="bg-cream/50 rounded-2xl px-4 py-3 text-sm font-bold text-gray-600 border border-transparent">+91</span>
                                <input id="business-phone" name="phone_number" defaultValue={profile?.phone_number} placeholder="10-digit mobile number" className="flex-1 bg-cream/50 border border-transparent focus:border-green-fresh focus:bg-white px-5 py-3 rounded-2xl outline-none transition-all font-bold" />
                             </div>
                        </div>
                        <div className="space-y-1.5 text-left">
                            <label className="text-[10px] font-black uppercase text-gray-600 ml-1 tracking-widest" htmlFor="farm-home-address">Farm/Home Address</label>
                            <textarea id="farm-home-address" name="address" defaultValue={profile?.address} placeholder="Mention Farm Location, Pincode, State..." className="w-full bg-cream/50 border border-transparent focus:border-green-fresh focus:bg-white px-5 py-4 rounded-2xl outline-none transition-all font-bold min-h-[120px] resize-none" />
                        </div>
                        <div className="flex gap-4">
                            <button className="bg-green-deep text-white px-10 py-4 rounded-2xl font-black text-sm shadow-xl hover:scale-105 active:scale-95 transition-all">
                                Update Merchant Info
                            </button>
                            <Link to="/user-profile" className="bg-white border-2 border-green-deep/10 text-green-deep px-6 py-4 rounded-2xl font-black text-sm hover:bg-cream transition-all flex items-center gap-2">
                                Dedicated View ↗
                            </Link>
                        </div>
                    </form>
                </div>
            </div>
        );
      case 'Payment Track':
        return (
          <div className="space-y-6">
            <div className="bg-white p-6 rounded-3xl shadow-sm border border-cream-dark">
                <h2 className="font-playfair text-2xl font-black text-green-deep">Income Tracker 💸</h2>
                <p className="text-gray-600 text-sm font-bold">Track verified payments and completed orders.</p>
            </div>

            <div className="grid grid-cols-1 gap-6">
                {orders.filter(o => o.status === 'PAID' || o.status === 'COMPLETED' || o.status === 'SHIPPED').length === 0 ? (
                    <div className="py-20 text-center bg-white rounded-3xl border border-cream-dark text-gray-600 font-bold italic">
                        No secured payments to track yet. Sell more crops! 🌾
                    </div>
                ) : (
                    orders.filter(o => o.status === 'PAID' || o.status === 'COMPLETED' || o.status === 'SHIPPED').map(order => (
                        <div key={order.id} className="bg-white p-8 rounded-[32px] shadow-sm border border-cream-dark hover:border-green-fresh transition-all group">
                            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-10">
                                <div className="flex items-center gap-6">
                                    <div className="w-16 h-16 bg-cream rounded-2xl flex items-center justify-center text-3xl shadow-inner">📦</div>
                                    <div>
                                        <h4 className="text-lg font-black text-green-deep">{order.product?.name}</h4>
                                        <p className="text-[10px] text-gray-600 font-black uppercase">Buyer: {order.buyer_name || 'Buyer'} · <span className="text-green-fresh">₹{order.total_price}</span></p>
                                    </div>
                                </div>

                                {/* Flow Tracker */}
                                <div className="flex-1 max-w-lg mx-auto">
                                    <div className="relative flex justify-between items-center px-4">
                                        <div className="absolute top-1/2 left-0 w-full h-[2px] bg-cream-dark -translate-y-1/2" />
                                        <div 
                                            className="absolute top-1/2 left-0 h-[2px] bg-amber -translate-y-1/2 transition-all duration-1000"
                                            style={{ width: (order.status === 'COMPLETED' || order.status === 'DELIVERED') ? '100%' : '50%' }}
                                        />

                                        <div className="relative z-10 flex flex-col items-center">
                                            <div className="w-8 h-8 rounded-full bg-green-fresh text-white flex items-center justify-center text-xs shadow-lg">✅</div>
                                            <p className="text-[9px] font-black uppercase mt-2 text-green-fresh">Buyer Paid</p>
                                        </div>

                                        <div className="relative z-10 flex flex-col items-center">
                                            <div className={`w-10 h-10 rounded-full flex items-center justify-center text-lg transition-all ${(order.status === 'COMPLETED' || order.status === 'DELIVERED') ? 'bg-green-fresh shadow-lg' : 'bg-amber text-white shadow-[0_0_20px_rgba(245,158,11,0.4)]'}`}>
                                                {(order.status === 'COMPLETED' || order.status === 'DELIVERED') ? '✅' : '🛡️'}
                                            </div>
                                            <p className={`text-[9px] font-black uppercase mt-2 ${(order.status === 'COMPLETED' || order.status === 'DELIVERED') ? 'text-green-fresh' : 'text-amber animate-pulse'}`}>
                                                {(order.status === 'COMPLETED' || order.status === 'DELIVERED') ? 'Order Completed' : 'Payment Verified'}
                                            </p>
                                        </div>

                                        <div className="relative z-10 flex flex-col items-center">
                                            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs transition-all ${(order.status === 'COMPLETED' || order.status === 'DELIVERED') ? 'bg-green-fresh text-white shadow-lg' : 'bg-cream-dark text-gray-300'}`}>💰</div>
                                            <p className={`text-[9px] font-black uppercase mt-2 ${(order.status === 'COMPLETED' || order.status === 'DELIVERED') ? 'text-green-fresh' : 'text-gray-300'}`}>Arrived in Bank</p>
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-cream/30 p-6 rounded-[24px] text-center lg:text-right min-w-[220px]">
                                    <p className="text-[10px] font-black text-gray-600 uppercase mb-1 tracking-tighter">Current Money Status</p>
                                    <p className={`text-md font-black uppercase ${(order.status === 'COMPLETED' || order.status === 'DELIVERED') ? 'text-green-fresh' : 'text-amber'}`}>
                                        {(order.status === 'COMPLETED' || order.status === 'DELIVERED') ? 'ORDER COMPLETED' : 'PAYMENT RECORDED'}
                                    </p>
                                    {order.status !== 'COMPLETED' && order.status !== 'DELIVERED' && (
                                        <p className="text-[9px] text-gray-600 italic mt-2">Automatic farmer payouts are not configured yet.</p>
                                    )}
                                </div>
                            </div>
                        </div>
                    ))
                )}
            </div>
          </div>
        );
      default:
        return <div>Tab under development</div>;
    }
  };

  if (loading) return <div className="min-h-screen bg-cream flex items-center justify-center font-bold">Harvesting Dashboard...</div>;

  return (
    <div className="min-h-screen bg-cream flex flex-col md:flex-row font-dmsans">
      {/* Sidebar - Specific to Farmer */}
      <aside className="w-full md:w-64 bg-green-deep text-white p-6 md:min-h-screen flex flex-col relative z-20">
        <div className="mb-10">
            <Link to="/" className="font-playfair text-[1.5rem] font-black cursor-pointer inline-block mb-6 text-white">
                <span>Agro</span>
                <span className="text-amber">Farmer</span>
            </Link>
            
            {/* User Profile Mini Summary - Link to Full Profile */}
            <Link 
                to="/user-profile" 
                className="bg-white/10 p-4 rounded-[24px] border border-white/10 flex items-center gap-3 hover:bg-white/20 transition-all cursor-pointer group"
            >
                <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-green-deep font-black shadow-sm overflow-hidden border-2 border-white group-hover:scale-110 transition-transform">
                    {profile?.photo_url ? <img src={profile.photo_url} className="w-full h-full object-cover" /> : profile?.first_name?.substring(0,1)}
                </div>
                <div className="overflow-hidden">
                    <p className="text-xs font-black truncate text-white">{profile?.first_name} {profile?.last_name}</p>
                    <p className="text-[10px] opacity-60 font-bold uppercase tracking-wider text-amber">Master Farmer</p>
                </div>
            </Link>
        </div>
        <nav className="space-y-2">
          {tabs.map((tab) => (
            <button key={tab} onClick={() => setActiveTab(tab)} className={`w-full text-left px-4 py-3 rounded-xl text-sm font-bold transition-all ${activeTab === tab ? 'bg-amber text-green-deep shadow-lg' : 'hover:bg-white/10 text-white/70'}`}>{tab}</button>
          ))}
        </nav>
        <div className="mt-auto pt-10 border-t border-white/10">
          <button onClick={handleLogout} className="text-white/50 hover:text-white text-sm font-bold">Logout →</button>
        </div>
      </aside>

      <main className="flex-1 p-6 md:p-10 relative z-10">
        <header className="mb-10 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div className="flex items-center gap-6">
                 {/* Farmer Identity Circle */}
                 <div className="w-16 h-16 rounded-full bg-white border-2 border-green-fresh shadow-lg overflow-hidden flex items-center justify-center text-green-deep font-black group transition-all hover:scale-105">
                     {profile?.photo_url ? <img src={profile.photo_url} className="w-full h-full object-cover" /> : profile?.first_name?.charAt(0)}
                 </div>
                 <div>
                    <div className="flex items-center gap-2 mb-1">
                        <h1 className="font-playfair text-3xl font-black text-green-deep">{activeTab}</h1>
                        <span className="bg-amber/20 text-amber text-[10px] font-black uppercase px-2 py-1 rounded">Farmer Account</span>
                         <button 
                            onClick={() => setShowLocationModal(true)}
                            className={`flex items-center gap-1.5 ml-4 px-3 py-1.5 rounded-full border shadow-sm overflow-hidden max-w-[200px] transition-all hover:scale-105 active:scale-95 ${locationName === 'Set Farm Area' ? 'bg-amber text-white border-amber animate-pulse' : 'bg-white/50 border-cream-dark text-green-deep'}`}
                         >
                             <span className="text-xs">📍</span>
                             <span className="text-[10px] font-black truncate">{locationName}</span>
                         </button>
                    </div>
                    <p className="text-gray-500 text-sm font-medium">Hello, Master {profile?.first_name}! Managing your fields today.</p>
                 </div>
            </div>
            <button onClick={() => setShowAddModal(true)} className="bg-green-fresh text-white px-6 py-2.5 rounded-full text-sm font-bold shadow-lg hover:scale-105 transition-all text-center">+ List New Crop</button>
        </header>
        {/* Verification status — real DB status only, never self-asserted */}
        {profile?.verification_status === 'verified' ? (
            <div className="mb-6 inline-flex items-center gap-2 bg-green-fresh/10 text-green-deep text-xs font-black px-4 py-2 rounded-full border border-green-fresh/20">✓ Verified farmer</div>
        ) : profile?.verification_status === 'pending' ? (
            <p className="mb-6 text-sm font-bold text-gray-500">Your verification is under review.</p>
        ) : (
            <p className="mb-6 text-sm font-bold text-green-deep">Get verified to build buyer trust — <Link to="/user-profile" className="underline hover:text-amber">verify your identity</Link>.</p>
        )}
        {renderContent()}
      </main>

      {/* Add Product Modal */}
      {showAddModal && (
          <div className="fixed inset-0 bg-green-deep/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-2xl rounded-[32px] overflow-hidden shadow-2xl flex flex-col">
                  <div className="bg-green-deep p-6 text-white flex justify-between items-center">
                      <h2 className="text-2xl font-playfair font-black">{editingProduct ? 'Edit Harvest' : 'List New Crop'}</h2>
                      <button onClick={() => { setShowAddModal(false); resetForm(); }} aria-label="Close listing form" className="text-white/40 hover:text-white text-2xl">×</button>
                  </div>
                  <form onSubmit={handlePublishProduct} className="p-8 grid grid-cols-1 md:grid-cols-2 gap-6 overflow-y-auto max-h-[70vh]">
                      <div className="md:col-span-2"><label className="text-xs font-bold uppercase text-gray-600" htmlFor="crop-name">Crop Name</label><input id="crop-name" required className="w-full bg-cream rounded-xl p-4 mt-1 border" placeholder="Wheat..." value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} /></div>
                      <div><label className="text-xs font-bold uppercase text-gray-600" htmlFor="quantity-2">Quantity</label><input id="quantity-2" required type="number" min="1" step="1" className="w-full bg-cream rounded-xl p-4 mt-1" value={formData.quantity} onChange={e => setFormData({...formData, quantity: e.target.value})} /></div>
                      <div><label className="text-xs font-bold uppercase text-gray-600" htmlFor="unit-2">Unit</label><select id="unit-2" className="w-full bg-cream rounded-xl p-4 mt-1 font-bold" value={formData.unit} onChange={e => setFormData({...formData, unit: e.target.value})}><option>kg</option><option>quintal</option></select></div>
                      <div className="md:col-span-2">
                        <label className="text-xs font-bold uppercase text-gray-600 font-black tracking-widest" htmlFor="crop-category">Crop Category</label>
                        <div className="relative group">
                          <input 
                              required 
                              id="crop-category"
                              list="category-suggestions"
                              className="w-full bg-cream rounded-xl p-4 mt-2 border-2 border-transparent focus:border-green-fresh outline-none font-bold text-sm transition-all"
                              placeholder="🌾 Select or type a category (e.g., Basmati Rice, Organic Kale...)"
                              value={formData.category} 
                              onChange={e => setFormData({...formData, category: e.target.value})}
                          />
                          <datalist id="category-suggestions">
                              <option value="Rice">🌾 Rice</option>
                              <option value="Vegetables">🥦 Vegetables</option>
                              <option value="Fruits">🍎 Fruits</option>
                              <option value="Grains">🌽 Grains</option>
                              <option value="Pulses">🥣 Pulses</option>
                              <option value="Spices">🌶 Spices</option>
                              <option value="Dairy">🥛 Dairy</option>
                              <option value="Poultry">🍗 Poultry</option>
                              <option value="Organic">🌿 Organic Items</option>
                              <option value="Seeds">🌱 Seeds</option>
                              <option value="Fertilizers">💩 Fertilizers</option>
                              <option value="Others">📦 Others</option>
                          </datalist>
                          <div className="absolute right-4 top-[60%] -translate-y-1/2 opacity-20 group-focus-within:opacity-100 transition-opacity">
                              ⌨
                          </div>
                        </div>
                      </div>
                      <div className="md:col-span-2"><label className="text-xs font-bold uppercase text-gray-600" htmlFor="selling-price">Selling Price (₹ per {formData.unit})</label><input id="selling-price" required type="number" min="0.01" step="0.01" className="w-full bg-cream rounded-xl p-4 mt-1 border-2 border-green-fresh" placeholder="₹" value={formData.user_price} onChange={e => setFormData({...formData, user_price: e.target.value})} /></div>
                      <div className="md:col-span-2"><label className="text-xs font-bold uppercase text-gray-600" htmlFor="harvest-address">Harvest Address</label><textarea id="harvest-address" required className="w-full bg-cream rounded-xl p-4 mt-1 border min-h-[80px]" placeholder="Specific field location, village, or warehouse address..." value={formData.address} onChange={e => setFormData({...formData, address: e.target.value})} /></div>
                      <div className="md:col-span-2 grid grid-cols-2 gap-4">
                          <label className="col-span-2 text-xs font-bold uppercase text-gray-600" htmlFor="crop-photo-1">Crop Photos {editingProduct && '(Leave empty to keep current)'}</label>
                          <div className="relative group">
                              <input id="crop-photo-1" type="file" onChange={e => handlePhotoChange(e, 1)} className="text-[10px] w-full" />
                              {preview1 && <img src={preview1} className="mt-2 w-16 h-16 rounded-lg object-cover border" />}
                          </div>
                          <div className="relative group">
                              <input id="crop-photo-2" aria-label="Crop photo 2" type="file" onChange={e => handlePhotoChange(e, 2)} className="text-[10px] w-full" />
                              {preview2 && <img src={preview2} className="mt-2 w-16 h-16 rounded-lg object-cover border" />}
                          </div>
                      </div>
                      <button disabled={isPublishing} className="md:col-span-2 bg-green-fresh text-white font-black py-4 rounded-xl mt-4">
                          {isPublishing ? 'Processing...' : (editingProduct ? 'Update Harvest' : 'List Harvest')}
                      </button>
                  </form>
              </div>
          </div>
      )}

      {/* Farmer Geolocation Modal */}
      {showLocationModal && (
          <div className="fixed inset-0 bg-green-deep/90 backdrop-blur-md z-[100] flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-md rounded-[48px] p-10 shadow-2xl text-center border-4 border-green-fresh/20 overflow-hidden relative">
                  <div className="relative z-10">
                      <div className="w-20 h-20 bg-green-fresh text-white text-3xl flex items-center justify-center rounded-full mx-auto mb-6 shadow-xl ring-8 ring-green-fresh/10">🚜</div>
                      <h2 className="text-2xl font-playfair font-black text-green-deep mb-4 uppercase tracking-tight">Geotag Your Farm</h2>
                      <p className="text-sm text-gray-500 font-bold mb-8 leading-relaxed px-4">
                          Allow AgroConnect to pin your farm's location so local buyers within <span className="text-green-fresh">50km</span> can find your fresh harvests!
                      </p>
                      
                      <button 
                          onClick={() => {
                              if ("geolocation" in navigator) {
                                  navigator.geolocation.getCurrentPosition(async (pos) => {
                                      const { latitude, longitude } = pos.coords;
                                      setUserLocation({ lat: latitude, lng: longitude });
                                      await supabase.from('profiles').update({ latitude, longitude }).eq('id', user.id);
                                      setShowLocationModal(false);
                                      alert("🌟 Farm location synced! You are now visible to local buyers. ✨");
                                      window.location.reload();
                                  });
                              }
                          }}
                          className="w-full bg-green-deep text-white py-5 rounded-[28px] font-black text-xs shadow-2xl hover:scale-105 active:scale-95 transition-all uppercase tracking-widest"
                      >
                          Enable Harvest Tracking
                      </button>
                      <button 
                          onClick={() => setShowLocationModal(false)}
                          className="mt-4 text-[10px] font-black uppercase text-gray-300 hover:text-amber transition-colors tracking-widest"
                      >
                          I'll tag it later
                      </button>
                  </div>
              </div>
          </div>
      )}
      {showLocationModal && (
        <div className="fixed inset-0 bg-green-deep/90 backdrop-blur-md z-[100] flex items-center justify-center p-4">
            <div className="bg-white w-full max-w-lg rounded-[48px] p-10 shadow-2xl text-center border-4 border-amber/20 relative">
                <div className="w-20 h-20 bg-green-deep text-white text-3xl flex items-center justify-center rounded-full mx-auto mb-6 shadow-xl ring-8 ring-green-deep/10">👨‍🌾</div>
                <h2 className="text-2xl font-playfair font-black text-green-deep mb-2 uppercase tracking-tight">Pin Your Farm</h2>
                <p className="text-xs text-gray-500 font-bold mb-8 leading-relaxed">
                    Set your farm's primary location. This address will be <span className="text-amber">automatically added</span> to all your product listings!
                </p>
                <div className="mb-6 relative">
                    <input 
                        name="farm-address" 
                        required 
                        autoComplete="off"
                        onChange={(e) => handleSearchSuggestions(e.target.value)}
                        placeholder="Enter City or Village Name..." 
                        className="w-full bg-cream rounded-2xl p-5 text-sm font-bold border-2 border-transparent focus:border-amber focus:bg-white outline-none h-[60px] shadow-inner transition-all"
                    />
                    {suggestions.length > 0 && (
                        <div className="absolute top-full left-0 right-0 bg-white shadow-2xl rounded-2xl mt-2 overflow-hidden z-[110] border border-cream-dark">
                            {suggestions.map((loc, i) => (
                                <button 
                                    key={i}
                                    onClick={() => handleSelectLocation(loc)}
                                    className="w-full px-5 py-4 text-left text-xs font-bold text-gray-600 hover:bg-green-fresh hover:text-white transition-colors border-b last:border-0"
                                >
                                    🚜 {loc.name}
                                </button>
                            ))}
                        </div>
                    )}
                    {isSearching && <div className="absolute right-4 top-[18px] text-[10px] font-black text-amber animate-pulse uppercase">Searching...</div>}
                </div>
                <button 
                    onClick={() => {
                        sessionStorage.setItem('farmerLocationDismissed', 'true');
                        setShowLocationModal(false);
                    }}
                    className="text-[10px] font-black uppercase text-gray-300 hover:text-red-400 transition-all tracking-widest outline-none"
                >
                    Dismiss
                </button>
            </div>
        </div>
      )}
      {/* Delete Confirmation Modal */}
      {showDeleteModal && (
          <div className="fixed inset-0 bg-green-deep/90 backdrop-blur-md z-[150] flex items-center justify-center p-4 animate-in fade-in duration-300">
              <div className="bg-white w-full max-w-sm rounded-[40px] p-8 shadow-2xl text-center border-4 border-red-400/20 relative overflow-hidden">
                  {/* Background Accents */}
                  <div className="absolute -top-10 -right-10 w-32 h-32 bg-red-400/10 rounded-full blur-3xl"></div>
                  <div className="absolute -bottom-10 -left-10 w-32 h-32 bg-amber/10 rounded-full blur-3xl"></div>

                  <div className="relative z-10">
                      <div className="w-20 h-20 bg-red-50 text-red-400 text-3xl flex items-center justify-center rounded-3xl mx-auto mb-6 shadow-sm border-2 border-red-400/10">
                          🗑
                      </div>
                      <h2 className="text-2xl font-playfair font-black text-green-deep mb-2 uppercase tracking-tight">Remove Crop?</h2>
                      <p className="text-xs text-gray-500 font-bold mb-8 leading-relaxed">
                          Are you sure you want to remove <span className="text-red-400 font-black">"{productToDelete?.name}"</span> from the marketplace? This action cannot be undone.
                      </p>
                      
                      <div className="flex flex-col gap-3">
                        <button 
                            disabled={isDeleting}
                            onClick={handleDeleteProduct}
                            className={`w-full py-4 rounded-2xl font-black text-xs shadow-xl transition-all uppercase tracking-widest ${isDeleting ? 'bg-gray-200 text-gray-500 cursor-not-allowed' : 'bg-red-400 text-white hover:bg-red-500 hover:scale-[1.02] active:scale-95'}`}
                        >
                            {isDeleting ? 'Deleting Forever...' : 'Yes, Permanently Delete'}
                        </button>
                        <button 
                            disabled={isDeleting}
                            onClick={() => {
                                setShowDeleteModal(false);
                                setProductToDelete(null);
                            }}
                            className="w-full bg-cream text-green-deep py-4 rounded-2xl font-black text-xs hover:bg-cream-dark transition-all uppercase tracking-widest disabled:opacity-50"
                        >
                            No, Keep it safe
                        </button>
                      </div>
                  </div>
              </div>
          </div>
      )}
      {/* 🚀 New Payment Escrow Notification */}
      {escrowNotification.show && (
          <div className="fixed top-24 right-10 z-[300] max-w-sm w-full bg-white rounded-[32px] p-6 shadow-[0_20px_50px_rgba(0,0,0,0.15)] border-l-8 border-green-fresh animate-in slide-in-from-right-10 duration-500">
              <div className="flex gap-4">
                  <div className="w-14 h-14 bg-green-fresh/10 text-green-fresh text-3xl flex items-center justify-center rounded-2xl shrink-0">💰</div>
                  <div>
                      <h4 className="text-md font-black text-green-deep mb-1">Buyer has Paid! ✨</h4>
                      <p className="text-xs text-gray-500 font-bold leading-relaxed">
                          A payment of <span className="text-green-fresh">₹{escrowNotification.amount}</span> for Order #{escrowNotification.orderId.slice(0,6)} has been verified by Razorpay.
                      </p>
                      <button 
                         onClick={() => { setActiveTab('Payment Track'); setEscrowNotification({ show: false, orderId: null, amount: 0 }); }}
                         className="mt-4 text-[10px] font-black text-green-fresh uppercase tracking-widest hover:underline"
                      >
                         Track Money Safety →
                      </button>
                  </div>
                  <button onClick={() => setEscrowNotification({ show: false, orderId: null, amount: 0 })} aria-label="Dismiss notification" className="text-gray-300 hover:text-red-400 text-xl font-bold">×</button>
              </div>
          </div>
      )}
      {/* 🚜 Farmer Success Notification */}
      {showListingSuccess && (
          <div className="fixed inset-0 z-[500] flex items-center justify-center p-4 bg-green-deep/20 backdrop-blur-md animate-in fade-in duration-300">
              <div className="bg-white max-w-sm w-full rounded-[40px] p-8 shadow-[0_40px_100px_rgba(0,0,0,0.2)] border-b-8 border-amber transform animate-in zoom-in-95 duration-500">
                  <div className="text-center">
                      <div className="w-24 h-24 bg-cream rounded-full flex items-center justify-center mx-auto mb-6 text-5xl shadow-inner animate-bounce text-slate-800">🚜</div>
                      <h3 className="text-2xl font-black text-green-deep uppercase tracking-tighter mb-2">Farmer Alert!</h3>
                      <p className="text-gray-500 font-bold text-sm leading-relaxed mb-8">{listingSuccessMsg}</p>
                      
                      <button 
                          onClick={() => setShowListingSuccess(false)}
                          className="w-full bg-green-deep text-white py-4 rounded-2xl font-black text-xs uppercase tracking-[0.2em] shadow-xl hover:scale-105 active:scale-95 transition-all"
                      >
                          Great! ✅
                      </button>
                  </div>
              </div>
          </div>
      )}
      {/* 🖼️ Full Screen Lightbox */}
      {lightbox.show && (
          <div className="fixed inset-0 z-[600] bg-black/95 backdrop-blur-2xl flex flex-col items-center justify-center p-4 lg:p-10 animate-in fade-in duration-300">
              <button 
                  onClick={() => setLightbox(prev => ({ ...prev, show: false }))}
                  aria-label="Close image viewer"
                  className="absolute top-8 right-8 text-white/40 hover:text-white text-4xl font-light transition-all hover:rotate-90 z-[610]"
              >
                  ×
              </button>

              <div className="w-full max-w-5xl aspect-video relative flex items-center justify-center group/light">
                  <img 
                      src={lightbox.images[lightbox.index]} 
                      className="max-w-full max-h-[80vh] object-contain rounded-3xl shadow-[0_0_100px_rgba(255,255,255,0.1)] transition-all duration-500 animate-in zoom-in-95" 
                      alt={lightbox.productName}
                  />

                  {lightbox.images.length > 1 && (
                      <>
                          <button 
                              onClick={(e) => { e.stopPropagation(); setLightbox(prev => ({ ...prev, index: (prev.index - 1 + prev.images.length) % prev.images.length })) }}
                              className="absolute left-4 lg:-left-12 p-4 text-white/30 hover:text-white transition-all text-4xl"
                          >
                              ‹
                          </button>
                          <button 
                              onClick={(e) => { e.stopPropagation(); setLightbox(prev => ({ ...prev, index: (prev.index + 1) % prev.images.length })) }}
                              className="absolute right-4 lg:-right-12 p-4 text-white/30 hover:text-white transition-all text-4xl"
                          >
                              ›
                          </button>

                          <div className="absolute -bottom-12 flex gap-3">
                              {lightbox.images.map((_, i) => (
                                  <div 
                                      key={i} 
                                      className={`h-1.5 transition-all duration-300 rounded-full ${i === lightbox.index ? 'w-12 bg-amber shadow-[0_0_15px_rgba(245,158,11,0.5)]' : 'w-4 bg-white/20'}`}
                                  ></div>
                              ))}
                          </div>
                      </>
                  )}
              </div>

              <div className="absolute top-8 left-1/2 -translate-x-1/2 text-center pointer-events-none">
                  <h4 className="text-white font-black uppercase tracking-[0.4em] text-xs mb-1 opacity-50">Harvest Inspection</h4>
                  <p className="text-amber font-black text-2xl uppercase tracking-tighter">{lightbox.productName}</p>
              </div>
          </div>
      )}
      {/* Ship with transporter (Stage 6) — pick a verified transporter,
          get a quote, pick a delivery window, book. Self-delivery falls
          back to the unchanged /ship-order call. */}
      {shipOrderId && (
          <div className="fixed inset-0 bg-green-deep/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-2xl rounded-[32px] overflow-hidden shadow-2xl flex flex-col">
                  <div className="bg-green-deep p-6 text-white flex justify-between items-center">
                      <h2 className="text-2xl font-playfair font-black">Book Delivery</h2>
                      <button onClick={() => setShipOrderId(null)} aria-label="Close delivery booking" className="text-white/40 hover:text-white text-2xl">×</button>
                  </div>
                  <div className="p-8 space-y-6 overflow-y-auto max-h-[70vh]">
                      {shipBookedId ? (
                          <div>
                              <p className="text-green-fresh font-black mb-4">Shipment booked — the order is marked shipped.</p>
                              <Link to={`/shipments/${shipBookedId}/track`} className="font-bold text-green-mid hover:text-green-deep">Track shipment →</Link>
                          </div>
                      ) : (
                          <>
                              {shipLoading ? (
                                  <p className="text-center py-10 text-gray-600 italic">Loading transporters...</p>
                              ) : shipTransporters.length === 0 ? (
                                  <p className="text-gray-500 font-medium py-10 text-center">No verified transporters available. Ship it yourself below.</p>
                              ) : (
                                  <div className="space-y-3">
                                      <p className="text-xs font-bold uppercase text-gray-600">Pick a transporter</p>
                                      {shipTransporters.map((t) => (
                                          <label key={t.id} className="flex items-center gap-3 bg-cream rounded-xl p-4 cursor-pointer">
                                              <input
                                                  type="radio"
                                                  name="ship-transporter"
                                                  checked={shipSelected === t.id}
                                                  onChange={() => { setShipSelected(t.id); setShipQuote(null); }}
                                              />
                                              <span className="font-bold text-green-deep">{t.vehicle_type} · {t.vehicle_number}</span>
                                              <span className="text-sm text-gray-500">
                                                  {(t.service_areas || []).join(', ')}
                                                  {t.rate_paise_per_km != null ? ` · ₹${(t.rate_paise_per_km / 100).toFixed(2)}/km` : ''}
                                                  {t.flat_rate_paise != null ? ` · ₹${(t.flat_rate_paise / 100).toFixed(2)} flat` : ''}
                                              </span>
                                          </label>
                                      ))}
                                      <button
                                          onClick={() => void handleGetQuote()}
                                          disabled={!shipSelected || shipQuoteLoading}
                                          className="bg-green-deep text-white font-bold px-6 py-3 rounded-xl disabled:opacity-50"
                                      >
                                          {shipQuoteLoading ? 'Getting quote...' : 'Get Quote'}
                                      </button>
                                  </div>
                              )}
                              {shipQuote && (
                                  <div className="bg-cream rounded-xl p-4">
                                      <p className="font-black text-green-deep text-lg">₹{(Number(shipQuote.price_paise || 0) / 100).toFixed(2)} {shipQuote.currency || 'INR'}</p>
                                      <p className="text-sm text-gray-500">
                                          {shipQuote.distance_km != null ? `Distance: ${shipQuote.distance_km} km` : 'Flat rate — no distance quoted'}
                                      </p>
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                                          <div>
                                              <label className="text-xs font-bold uppercase text-gray-600" htmlFor="delivery-window-start">Delivery window start</label>
                                              <input id="delivery-window-start" type="datetime-local" className="w-full bg-white rounded-xl p-4 mt-1" value={shipWindowStart} onChange={(e) => setShipWindowStart(e.target.value)} />
                                          </div>
                                          <div>
                                              <label className="text-xs font-bold uppercase text-gray-600" htmlFor="delivery-window-end">Delivery window end</label>
                                              <input id="delivery-window-end" type="datetime-local" className="w-full bg-white rounded-xl p-4 mt-1" value={shipWindowEnd} onChange={(e) => setShipWindowEnd(e.target.value)} />
                                          </div>
                                      </div>
                                      <button
                                          onClick={() => void handleBookShipment()}
                                          disabled={shipBooking}
                                          className="mt-4 bg-green-fresh text-white font-black py-4 px-8 rounded-xl disabled:opacity-50"
                                      >
                                          {shipBooking ? 'Booking...' : 'Book Shipment'}
                                      </button>
                                  </div>
                              )}
                              {shipError && <p aria-live="polite" className="text-sm text-red-600">{shipError}</p>}
                              <div className="border-t border-cream-dark pt-4">
                                  <p className="text-sm text-gray-500 mb-3">Delivering it yourself instead?</p>
                                  <button
                                      onClick={() => { void handleShipWithoutTransporter(shipOrderId); setShipOrderId(null); }}
                                      disabled={processingOrders[shipOrderId]}
                                      className="bg-white border-2 border-green-deep/10 text-green-deep font-bold px-6 py-3 rounded-xl disabled:opacity-50"
                                  >
                                      {processingOrders[shipOrderId] ? 'Shipping...' : 'Ship Without Transporter'}
                                  </button>
                              </div>
                          </>
                      )}
                  </div>
              </div>
          </div>
      )}
    </div>
  );
};

export default FarmerDashboard;
