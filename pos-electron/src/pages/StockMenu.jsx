import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import { MENU_ICONS, MenuGlyph, ProductMark } from '../components/menuIcons';
import PhotoCrop from '../components/PhotoCrop';
import StockCountPanel from '../components/StockCountPanel';
import './StockMenu.css';

function formatUnitPrice(value) {
    if (value == null || value === '') return '—';
    const amount = Number(value);
    if (!Number.isFinite(amount)) return '—';
    const scaled = Math.round((amount + Number.EPSILON) * 10000) / 10000;
    if (Number.isInteger(scaled)) return String(scaled);
    const trimmed = scaled.toFixed(4).replace(/0+$/, '');
    const fraction = trimmed.split('.')[1] || '';
    if (fraction.length < 2) return scaled.toFixed(2);
    return trimmed;
}

const StockMenu = () => {
    const navigate = useNavigate();
    const [activeTab, setActiveTab] = useState('inventory');
    const [ingredients, setIngredients] = useState([]);
    const [categories, setCategories] = useState([]);
    const [products, setProducts] = useState([]);
    const [selectedProduct, setSelectedProduct] = useState(null);
    const [currentRecipe, setCurrentRecipe] = useState([]);

    const [showModal, setShowModal] = useState(null);
    const [formData, setFormData] = useState({});
    const [selectedCategoryId, setSelectedCategoryId] = useState(null);
    const [cropSrc, setCropSrc] = useState(null);
    const [dialog, setDialog] = useState(null);
    const [stations, setStations] = useState([]);
    const [stationName, setStationName] = useState('');

    useEffect(() => { fetchData(); }, []);

    useEffect(() => {
        if (!categories.length) {
            setSelectedCategoryId(null);
            return;
        }
        setSelectedCategoryId(prev => (categories.some(cat => cat.id === prev) ? prev : categories[0].id));
    }, [categories]);

    const fetchData = async () => {
        try {
            const [ingRes, menuRes, stationRes] = await Promise.all([
                api.get('/inventory/ingredients'),
                api.get('/menu'),
                api.get('/stations').catch(() => ({ data: [] }))
            ]);

            setIngredients(ingRes.data || []);
            setCategories(menuRes.data || []);
            setStations(stationRes.data || []);

            let allProducts = [];
            menuRes.data.forEach(cat => {
                const catProducts = cat.Products || cat.products || [];
                catProducts.forEach(p => {
                    allProducts.push({
                        ...p,
                        Category: { id: cat.id, name: cat.name, icon: cat.icon }
                    });
                });
            });
            setProducts(allProducts);

            // BÜYÜ BURADA: Açık olan Pop-up'ları ve Reçete ekranını Mermi gibi tazeler!
            setFormData(prev => {
                if (!prev || !prev.id) return prev;
                return allProducts.find(p => p.id === prev.id) || prev;
            });

            setSelectedProduct(prev => {
                if (!prev || !prev.id) return prev;
                return allProducts.find(p => p.id === prev.id) || prev;
            });

        } catch (error) { console.error('Veri çekme hatası:', error); }
    };

    const handleRecipeSelect = async (product) => {
        setSelectedProduct(product);
        setCurrentRecipe([]);
        try {
            const res = await api.get(`/inventory/recipes/${product.id}`);
            setCurrentRecipe(res.data || []);
        } catch (error) {
            console.error("Reçete çekilemedi:", error);
            setCurrentRecipe([]);
        }
    };

    const explainFailure = (error) => {
        const raw = error.response?.data?.message || error.message || '';
        if (raw.includes('formülünde')) return 'Bu hammadde bir reçetede kullanılıyor. Önce reçeteden çıkar.';
        if (raw.includes('kategoride ürünler')) return 'Bu kategoride ürün var. Önce ürünleri sil.';
        if (raw.includes('Açık satışı')) return 'Ürünün açık adisyonu var. Satış kapanınca tekrar dene.';
        return raw || 'İşlem tamamlanamadı.';
    };

    const askDelete = (copy, run) => {
        setDialog({ title: copy.title, message: copy.message, confirmLabel: 'Sil', danger: true, run });
    };

    const handleDelete = (url, id, copy) => {
        askDelete(copy, async () => {
            try {
                await api.delete(`${url}/${id}`);
                fetchData();
                if (activeTab === 'recipes') setSelectedProduct(null);
            } catch (error) {
                setDialog({ title: 'Silinemedi', message: explainFailure(error) });
            }
        });
    };

    const handleFormSubmit = async (e, url) => {
        e.preventDefault();
        try {
            if (formData.id) {
                await api.put(`${url}/${formData.id}`, formData);
            } else {
                await api.post(url, formData);
            }
            setShowModal(null);
            setFormData({});
            fetchData();
        } catch (error) {
            setDialog({ title: 'Kaydedilemedi', message: explainFailure(error) });
        }
    };

    const handleRecipeSubmit = async (e) => {
        e.preventDefault();
        try {
            await api.post('/inventory/recipes', {
                product_id: selectedProduct.id,
                ...formData
            });
            setShowModal(null);
            handleRecipeSelect(selectedProduct);
        } catch (err) {
            setDialog({ title: 'Eklenemedi', message: explainFailure(err) });
        }
    };

    const runDialog = async () => {
        const job = dialog?.run;
        setDialog(null);
        if (job) await job();
    };

    const closeModal = () => {
        if (cropSrc) URL.revokeObjectURL(cropSrc);
        setCropSrc(null);
        setShowModal(null);
    };

    const onPhoto = (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        if (cropSrc) URL.revokeObjectURL(cropSrc);
        setCropSrc(URL.createObjectURL(file));
    };

    useEffect(() => {
        if (!dialog) return undefined;
        const onKey = (event) => {
            if (event.key === 'Escape') setDialog(null);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [dialog]);

    const visibleProducts = products.filter(prod => String(prod.Category?.id || prod.category_id) === String(selectedCategoryId));

    const branchUnitCost = (ingredientId) => {
        const row = ingredients.find(item => Number(item.id) === Number(ingredientId));
        if (!row || row.avg_unit_cost == null || row.avg_unit_cost === '') return null;
        const amount = Number(row.avg_unit_cost);
        return Number.isFinite(amount) ? amount : null;
    };

    const recipeCost = (lines) => {
        if (!lines.length) return 0;
        let total = 0;
        for (const line of lines) {
            const unit = branchUnitCost(line.ingredient_id);
            if (unit == null) return null;
            total += Number(line.amount_used) * unit;
        }
        return Math.round((total + Number.EPSILON) * 100) / 100;
    };

    const stationIdsOf = (form) => {
        if (Array.isArray(form?.station_ids)) return form.station_ids.map(id => Number(id));
        return (form?.Stations || []).map(station => station.id);
    };

    const toggleProductStation = (stationId) => {
        const current = stationIdsOf(formData);
        const station_ids = current.includes(stationId)
            ? current.filter(id => id !== stationId)
            : [...current, stationId];
        setFormData({ ...formData, station_ids });
    };

    const categoryProductCount = (categoryId) => products.filter(prod => (
        String(prod.Category?.id || prod.category_id) === String(categoryId)
    )).length;

    const applyCategoryStations = () => {
        if (!formData.id) return;
        const station_ids = stationIdsOf(formData);
        const write = async () => {
            try {
                await api.put(`/menu/category/${formData.id}/stations`, { station_ids });
                setShowModal(null);
                setFormData({});
                fetchData();
            } catch (error) {
                setDialog({ title: 'Yazılamadı', message: explainFailure(error) });
            }
        };
        if (station_ids.length) {
            write();
            return;
        }
        const count = categoryProductCount(formData.id);
        setDialog({
            title: 'Yalnız kasa',
            message: count
                ? `Bu kategorideki ${count} ürün yalnız kasada kalır.`
                : 'Bu kategoride ürün yok.',
            confirmLabel: 'Yaz',
            run: write
        });
    };

    const addStation = async (event) => {
        event.preventDefault();
        const name = stationName.trim();
        if (!name) return;
        try {
            await api.post('/stations', { name });
            setStationName('');
            fetchData();
        } catch (error) {
            setDialog({ title: 'Eklenemedi', message: explainFailure(error) });
        }
    };

    const renameStation = async (station, value) => {
        const name = value.trim();
        if (!name || name === station.name) return;
        try {
            await api.put(`/stations/${station.id}`, { name });
            fetchData();
        } catch (error) {
            setDialog({ title: 'Kaydedilemedi', message: explainFailure(error) });
            fetchData();
        }
    };

    const toggleStation = async (station) => {
        try {
            await api.put(`/stations/${station.id}/branch`, { is_enabled: !station.is_enabled });
            fetchData();
        } catch (error) {
            setDialog({ title: 'Kaydedilemedi', message: explainFailure(error) });
        }
    };

    const baseRecipe = currentRecipe.filter(line => line.option_id == null);
    const baseCost = recipeCost(baseRecipe);

    return (
        <div className="stock-menu-layout">
            <header className="stock-header">
                <div className="header-left">
                    <button onClick={() => navigate('/admin')} className="back-btn">⬅ Geri</button>
                    <h2>STOK & MENÜ YÖNETİMİ</h2>
                </div>
                <div className="tab-bar">
                    <button className={activeTab === 'inventory' ? 'active' : ''} onClick={() => setActiveTab('inventory')}>📦 Stok</button>
                    <button className={activeTab === 'menu' ? 'active' : ''} onClick={() => setActiveTab('menu')}>🍹 Menü</button>
                    <button className={activeTab === 'stations' ? 'active' : ''} onClick={() => setActiveTab('stations')}>İstasyonlar</button>
                    <button className={activeTab === 'recipes' ? 'active' : ''} onClick={() => setActiveTab('recipes')}>🔬 Reçeteler</button>
                    <button className={activeTab === 'counts' ? 'active' : ''} onClick={() => setActiveTab('counts')}>Sayım</button>
                </div>
            </header>

            <main className="stock-content">
                {activeTab === 'inventory' && (
                    <div className="table-container">
                        <div className="table-actions">
                            <button className="add-btn" onClick={() => { setFormData({ unit: 'cl' }); setShowModal('ingredient'); }}>+ Yeni Hammadde</button>
                        </div>
                        <table className="luxury-table">
                            <thead><tr><th>Ad</th><th>Güncel Stok</th><th>Birim fiyat</th><th>Birim</th><th>Kritik</th><th>İşlem</th></tr></thead>
                            <tbody>
                                {ingredients.map(ing => (
                                    <tr key={ing.id} className={ing.stock_amount <= ing.critical_level ? 'warning' : ''}>
                                        <td>{ing.name}</td>
                                        <td>{ing.stock_amount}</td>
                                        <td>{formatUnitPrice(ing.avg_unit_cost)}</td>
                                        <td>{ing.unit}</td>
                                        <td>{ing.critical_level}</td>
                                        <td>
                                            <button className="edit-icon" onClick={() => { setFormData(ing); setShowModal('ingredient'); }}>✎</button>
                                            <button className="delete-icon" onClick={() => handleDelete('/inventory/ingredients', ing.id, { title: 'Hammaddeyi sil', message: `${ing.name} ve bu şubedeki stoku silinir. Reçetede geçiyorsa silinmez.` })}>✕</button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

                {activeTab === 'menu' && (
                    <div className="menu-split">
                        <div className="categories-side">
                            <div className="pane-head">
                                <h3>Kategoriler</h3>
                                <button className="add-btn-small" onClick={() => { setFormData({ icon: '' }); setShowModal('category'); }}>+ Ekle</button>
                            </div>
                            <div className="cat-list">
                                {categories.map(cat => (
                                    <div
                                        key={cat.id}
                                        className={`cat-item${cat.id === selectedCategoryId ? ' selected' : ''}`}
                                        onClick={() => setSelectedCategoryId(cat.id)}
                                    >
                                        <span className="cat-item-main">
                                            <MenuGlyph name={cat.icon} />
                                            <span>{cat.name}</span>
                                        </span>
                                        <span className="cat-actions">
                                            <button type="button" className="edit-icon" onClick={(event) => { event.stopPropagation(); setFormData({ id: cat.id, name: cat.name, icon: cat.icon || '' }); setShowModal('category'); }}>✎</button>
                                            <button type="button" onClick={(event) => { event.stopPropagation(); handleDelete('/menu/category', cat.id, { title: 'Kategoriyi sil', message: `${cat.name} silinir. İçinde ürün varsa silinmez.` }); }}>✕</button>
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                        <div className="products-side">
                            <div className="pane-head">
                                <h3>Ürünler</h3>
                                <button className="add-btn" onClick={() => { setFormData({ category_id: selectedCategoryId || '', station_ids: [] }); setShowModal('product'); }}>+ Yeni Ürün</button>
                            </div>
                            <div className="product-scroll">
                                <table className="luxury-table">
                                    <thead><tr><th>Ürün</th><th>Fiyat</th><th>Kategori</th><th>İşlem</th></tr></thead>
                                    <tbody>
                                        {visibleProducts.map(prod => (
                                            <tr key={prod.id}>
                                                <td>
                                                    <span className="prod-cell">
                                                        <ProductMark photo={prod.photo} icon={prod.Category?.icon} />
                                                        <span>
                                                            {prod.name}
                                                            {(prod.Stations || []).length === 0 && <span className="cashier-only">Yalnız kasa</span>}
                                                        </span>
                                                    </span>
                                                </td>
                                                <td>₺{parseFloat(prod.price).toFixed(2)}</td>
                                                <td>{prod.Category?.name || 'Kategorisiz'}</td>
                                                <td>
                                                    <span className="row-actions">
                                                        <button type="button" className="edit-icon" onClick={() => { setFormData(prod); setShowModal('product'); }}>✎</button>
                                                        <button type="button" className="option-manage-btn" onClick={() => { setFormData(prod); setShowModal('manage_options'); }}>⚙️</button>
                                                        <button type="button" className="delete-icon" onClick={() => handleDelete('/menu/product', prod.id, { title: 'Ürünü sil', message: `${prod.name} menüden kalkar. Satış görmüşse pasife alınır. Açık adisyondaysa silinmez.` })}>✕</button>
                                                    </span>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                )}

                {activeTab === 'stations' && (
                    <div className="table-container">
                        <form className="station-create" onSubmit={addStation}>
                            <input
                                type="text"
                                value={stationName}
                                maxLength={40}
                                placeholder="İstasyon adı"
                                onChange={event => setStationName(event.target.value)}
                            />
                            <button type="submit" className="add-btn">Ekle</button>
                        </form>
                        <table className="luxury-table">
                            <thead><tr><th>Ad</th><th>Bu şubede</th><th>İşlem</th></tr></thead>
                            <tbody>
                                {stations.map(station => (
                                    <tr key={station.id}>
                                        <td>
                                            <input
                                                className="station-name"
                                                defaultValue={station.name}
                                                maxLength={40}
                                                onBlur={event => renameStation(station, event.target.value)}
                                            />
                                        </td>
                                        <td>
                                            <button type="button" className="edit-icon" onClick={() => toggleStation(station)}>
                                                {station.is_enabled ? 'Açık' : 'Kapalı'}
                                            </button>
                                        </td>
                                        <td>
                                            <button type="button" className="delete-icon" onClick={() => handleDelete('/stations', station.id, { title: 'İstasyonu sil', message: `${station.name} silinir. Bağlı ürünü veya açık fişi varsa silinmez.` })}>✕</button>
                                        </td>
                                    </tr>
                                ))}
                                {stations.length === 0 && <tr><td colSpan="3">İstasyon yok</td></tr>}
                            </tbody>
                        </table>
                    </div>
                )}

                {activeTab === 'counts' && <StockCountPanel ingredients={ingredients} mode="approve" />}

                {activeTab === 'recipes' && (
                    <div className="recipe-layout">
                        <div className="recipe-products">
                            <h3>Ürünler</h3>
                            <div className="recipe-cats">
                                {categories.map(cat => (
                                    <button
                                        key={cat.id}
                                        type="button"
                                        className={cat.id === selectedCategoryId ? 'active' : ''}
                                        onClick={() => setSelectedCategoryId(cat.id)}
                                    >
                                        <MenuGlyph name={cat.icon} />
                                        {cat.name}
                                    </button>
                                ))}
                            </div>
                            <div className="prod-scroll-list">
                                {visibleProducts.map(p => (
                                    <button key={p.id} type="button" className={selectedProduct?.id === p.id ? 'active' : ''} onClick={() => handleRecipeSelect(p)}>{p.name}</button>
                                ))}
                            </div>
                        </div>
                        <div className="recipe-details">
                            {selectedProduct ? (
                                <div className="recipes-container" style={{ padding: '10px' }}>

                                    {/* --- 1. ANA REÇETE KISMI --- */}
                                    <div className="recipe-section" style={{ background: '#111', padding: '20px', borderRadius: '12px', border: '1px solid var(--primary-color)', marginBottom: '30px' }}>
                                        <div className="recipe-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
                                            <div>
                                                <h3 style={{ color: 'var(--primary-color)', margin: 0 }}>🌟 {selectedProduct.name} (Ana Reçete)</h3>
                                                <p className="recipe-cost-line">
                                                    <span>Satış ₺{Number(selectedProduct.price || 0).toFixed(2)}</span>
                                                    <span>Maliyet {baseCost == null ? '—' : `₺${baseCost.toFixed(2)}`}</span>
                                                </p>
                                            </div>
                                            <button className="add-btn-small" onClick={() => {
                                                setFormData({ product_id: selectedProduct.id, option_id: null });
                                                setShowModal('recipe');
                                            }}>+ Ana Reçeteye Ekle</button>
                                        </div>

                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                                            {currentRecipe.filter(r => r.option_id === null).length > 0 ? (
                                                currentRecipe.filter(r => r.option_id === null).map(ing => (
                                                    <div key={ing.recipe_id} style={{ background: 'color-mix(in srgb, var(--accent) 10%, transparent)', border: '1px solid var(--accent)', padding: '8px 12px', borderRadius: '20px', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                        <span style={{ color: '#fff' }}>{ing.name}</span>
                                                        <span style={{ color: 'var(--accent)', fontWeight: 'bold' }}>{ing.amount_used}{ing.unit}</span>
                                                        <button style={{ background: 'transparent', border: 'none', color: '#e63946', cursor: 'pointer', fontSize: '14px', marginLeft: '5px' }} onClick={async () => {
                                                            await api.delete(`/inventory/recipes/${ing.recipe_id}`);
                                                            handleRecipeSelect(selectedProduct);
                                                        }}>✕</button>
                                                    </div>
                                                ))
                                            ) : (
                                                <div style={{ color: '#666', fontStyle: 'italic', fontSize: '13px' }}>Ana reçete henüz oluşturulmadı.</div>
                                            )}
                                        </div>
                                    </div>

                                    {/* --- 2. SEÇENEKLERİN REÇETELERİ (GRID & CHIP TASARIMI) --- */}
                                    {selectedProduct.ProductOptionGroups?.length > 0 && (
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px' }}>
                                            {selectedProduct.ProductOptionGroups.map(group => (
                                                <div key={group.id} className="recipe-group-card" style={{ background: '#111', padding: '15px', borderRadius: '12px', border: '1px solid #333' }}>
                                                    <h3 style={{ color: group.type === 'secim' ? '#ff4444' : '#00ffcc', margin: '0 0 15px 0', fontSize: '15px', borderBottom: '1px solid #222', paddingBottom: '10px' }}>
                                                        {group.type === 'secim' ? '🔘' : '☑️'} {group.name.toUpperCase()} GRUBU
                                                    </h3>

                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                                        {group.ProductOptions?.length > 0 ? group.ProductOptions.map(opt => {
                                                            const optRecipes = currentRecipe.filter(r => r.option_id === opt.id);
                                                            return (
                                                                <div key={opt.id} style={{ background: '#1a1a1a', border: '1px solid #222', borderRadius: '8px', padding: '12px' }}>
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                                                        <h4 style={{ color: '#fff', margin: 0, fontSize: '14px' }}>{opt.name} <span style={{ color: '#666', fontSize: '11px' }}>(+₺{opt.price_diff})</span></h4>
                                                                        <button className="add-btn-small" style={{ fontSize: '10px', padding: '5px 10px', background: '#222', color: '#fff', border: '1px solid #444' }} onClick={() => {
                                                                            setFormData({ product_id: selectedProduct.id, option_id: opt.id });
                                                                            setShowModal('recipe');
                                                                        }}>+ Ekle</button>
                                                                    </div>

                                                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                                                        {optRecipes.length > 0 ? (
                                                                            optRecipes.map(ing => (
                                                                                <div key={ing.recipe_id} style={{ background: '#222', border: '1px solid #444', padding: '4px 10px', borderRadius: '15px', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                                    <span style={{ color: '#ccc' }}>{ing.name}:</span>
                                                                                    <span style={{ color: '#00ffcc', fontWeight: 'bold' }}>+{ing.amount_used}{ing.unit}</span>
                                                                                    <button style={{ background: 'none', border: 'none', color: '#e63946', cursor: 'pointer', marginLeft: '4px' }} onClick={async () => {
                                                                                        await api.delete(`/inventory/recipes/${ing.recipe_id}`);
                                                                                        handleRecipeSelect(selectedProduct);
                                                                                    }}>✕</button>
                                                                                </div>
                                                                            ))
                                                                        ) : (
                                                                            <div style={{ fontSize: '11px', color: '#555', fontStyle: 'italic' }}>Bu seçeneğe ekstra reçete atanmamış.</div>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            );
                                                        }) : <div style={{ color: '#555', fontSize: '12px' }}>Bu grupta seçenek yok.</div>}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            ) : <div className="empty-state">Düzenlemek için ürün seçin.</div>}
                        </div>
                    </div>
                )}
            </main>

            {showModal && (
                <div className="modal-overlay">
                    <div className={`modal-box${showModal === 'category' ? ' category-editor' : ''}${showModal === 'product' ? ' product-editor' : ''}${showModal === 'ingredient' ? ' ingredient-editor' : ''}${showModal === 'recipe' ? ' recipe-editor' : ''}${showModal === 'manage_options' ? ' options-editor' : ''}`}>
                        <button className="close-modal" onClick={closeModal}>✖</button>

                        {showModal === 'ingredient' && (
                            <form onSubmit={(e) => handleFormSubmit(e, '/inventory/ingredients')}>
                                <h3>{formData.id ? 'Hammaddeyi düzenle' : 'Yeni Hammadde'}</h3>
                                <label className="field">
                                    <span>Ad</span>
                                    <input type="text" value={formData.name || ''} onChange={e => setFormData({ ...formData, name: e.target.value })} required />
                                </label>
                                <label className="field">
                                    <span>Stok</span>
                                    <input type="number" step="0.01" value={formData.stock_amount ?? ''} onChange={e => setFormData({ ...formData, stock_amount: e.target.value })} required />
                                </label>
                                <label className="field">
                                    <span>Birim</span>
                                    <select value={formData.unit || 'cl'} onChange={e => setFormData({ ...formData, unit: e.target.value })}>
                                        <option value="cl">cl</option><option value="adet">adet</option><option value="gr">gr</option><option value="kg">kg</option><option value="lt">lt</option>
                                    </select>
                                </label>
                                <label className="field">
                                    <span>Paket boyutu</span>
                                    <input type="number" step="0.01" min="0" value={formData.pack_size ?? ''} onChange={e => setFormData({ ...formData, pack_size: e.target.value })} />
                                </label>
                                <label className="field">
                                    <span>Bölge</span>
                                    <input type="text" maxLength={40} value={formData.zone || ''} onChange={e => setFormData({ ...formData, zone: e.target.value })} />
                                </label>
                                <label className="field">
                                    <span>Kritik seviye</span>
                                    <input type="number" step="0.01" value={formData.critical_level ?? ''} onChange={e => setFormData({ ...formData, critical_level: e.target.value })} required />
                                </label>
                                <button type="submit">Kaydet</button>
                            </form>
                        )}

                        {showModal === 'category' && (
                            <form onSubmit={(e) => handleFormSubmit(e, '/menu/category')}>
                                <h3>{formData.id ? 'Kategoriyi düzenle' : 'Yeni Kategori'}</h3>
                                <label className="field">
                                    <span>Kategori adı</span>
                                    <input type="text" value={formData.name || ''} onChange={e => setFormData({ ...formData, name: e.target.value })} required />
                                </label>
                                <div className="field">
                                    <span>Simge</span>
                                <div className="icon-grid">
                                    <button type="button" className={`icon-pick${!formData.icon ? ' selected' : ''}`} onClick={() => setFormData({ ...formData, icon: '' })}>Yok</button>
                                    {MENU_ICONS.map(item => (
                                        <button key={item.key} type="button" className={`icon-pick${formData.icon === item.key ? ' selected' : ''}`} title={item.label} onClick={() => setFormData({ ...formData, icon: item.key })}>
                                            <MenuGlyph name={item.key} />
                                        </button>
                                    ))}
                                </div>
                                </div>
                                {formData.id && (
                                    <div className="field">
                                        <span>İstasyonlar</span>
                                        <div className="station-picks">
                                            {stations.map(station => {
                                                const selected = stationIdsOf(formData).includes(station.id);
                                                return (
                                                    <label key={station.id}>
                                                        <input
                                                            type="checkbox"
                                                            checked={selected}
                                                            onChange={() => toggleProductStation(station.id)}
                                                        />
                                                        {station.name}
                                                    </label>
                                                );
                                            })}
                                        </div>
                                        <small className="field-hint">Seçim kategoride durmaz. Kayıt her ürünün üstüne yazılır. Açık fişler değişmez.</small>
                                        <button type="button" className="ghost-btn station-apply" onClick={applyCategoryStations}>Ürünlere yaz</button>
                                    </div>
                                )}
                                <div className="modal-actions">
                                    <button type="button" className="ghost-btn" onClick={() => setShowModal(null)}>Vazgeç</button>
                                    <button type="submit">Kaydet</button>
                                </div>
                            </form>
                        )}

                        {showModal === 'product' && (
                            <form onSubmit={(e) => handleFormSubmit(e, '/menu/product')}>
                                <h3>{formData.id ? 'Ürünü düzenle' : 'Yeni Ürün'}</h3>
                                <label className="field">
                                    <span>Ürün adı</span>
                                    <input type="text" value={formData.name || ''} onChange={e => setFormData({ ...formData, name: e.target.value })} required />
                                </label>
                                <label className="field">
                                    <span>Fiyat</span>
                                    <input type="number" step="0.01" value={formData.price ?? ''} onChange={e => setFormData({ ...formData, price: e.target.value })} required />
                                </label>
                                <label className="field">
                                    <span>Kategori</span>
                                    <select value={formData.category_id || ''} onChange={e => setFormData({ ...formData, category_id: e.target.value })} required>
                                        <option value="">Seçin</option>
                                        {categories.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                                    </select>
                                </label>
                                <div className="field">
                                    <span>İstasyonlar</span>
                                    <div className="station-picks">
                                        {stations.map(station => {
                                            const selected = stationIdsOf(formData).includes(station.id);
                                            return (
                                                <label key={station.id}>
                                                    <input
                                                        type="checkbox"
                                                        checked={selected}
                                                        onChange={() => toggleProductStation(station.id)}
                                                    />
                                                    {station.name}
                                                </label>
                                            );
                                        })}
                                    </div>
                                    <small className="field-hint">İstasyon seçilmezse ürün yalnız kasada kalır.</small>
                                </div>
                                <label className="field">
                                    <span>Mutfak notu</span>
                                    <textarea
                                        value={formData.instructions || ''}
                                        onChange={e => setFormData({ ...formData, instructions: e.target.value })}
                                        rows="3"
                                    />
                                </label>

                                {cropSrc ? (
                                    <PhotoCrop
                                        src={cropSrc}
                                        onCancel={() => { URL.revokeObjectURL(cropSrc); setCropSrc(null); }}
                                        onConfirm={(photo) => { URL.revokeObjectURL(cropSrc); setCropSrc(null); setFormData(prev => ({ ...prev, photo })); }}
                                        onError={(message) => setDialog({ title: 'Fotoğraf alınamadı', message })}
                                    />
                                ) : (
                                    <>
                                        <div className="field">
                                            <span>Fotoğraf</span>
                                        <div className="photo-field">
                                            <ProductMark photo={formData.photo} icon={categories.find(cat => String(cat.id) === String(formData.category_id))?.icon} />
                                            <label className="photo-pick">
                                                Fotoğraf seç
                                                <input type="file" accept="image/*" onChange={onPhoto} />
                                            </label>
                                            {formData.photo ? <button type="button" className="ghost-btn" onClick={() => setFormData({ ...formData, photo: '' })}>Kaldır</button> : null}
                                        </div>
                                        </div>
                                        <button type="submit">Kaydet</button>
                                    </>
                                )}
                            </form>
                        )}
                        {showModal === 'recipe' && (
                            <form onSubmit={handleRecipeSubmit}>
                                <h3>{selectedProduct.name} Reçetesi</h3>
                                <p style={{ color: '#aaa', marginBottom: '15px' }}>
                                    Hedef: {formData.option_id
                                        ? <span style={{ color: '#00ffcc' }}>
                                            Seçenek ({
                                                // BÜYÜ BURADA: Grupların içindeki seçenekleri birleştirip ismini buluyoruz
                                                selectedProduct.ProductOptionGroups?.flatMap(g => g.ProductOptions || []).find(o => o.id === formData.option_id)?.name || 'Bilinmeyen'
                                            })
                                        </span>
                                        : <span style={{ color: 'var(--primary-color)' }}>Ana Reçete</span>}
                                </p>

                                <label className="field">
                                    <span>Hammadde</span>
                                    <select value={formData.ingredient_id || ''} onChange={e => setFormData({ ...formData, ingredient_id: e.target.value })} required>
                                        <option value="">Seçin</option>
                                        {ingredients.map(ing => <option key={ing.id} value={ing.id}>{ing.name} ({ing.unit})</option>)}
                                    </select>
                                </label>
                                <label className="field">
                                    <span>Miktar</span>
                                    <input type="number" step="0.01" value={formData.amount_used ?? ''} onChange={e => setFormData({ ...formData, amount_used: e.target.value })} required />
                                </label>
                                <button type="submit">Ekle</button>
                            </form>
                        )}

                        {showModal === 'manage_options' && (
                            <div className="options-panel">
                                <h3>{formData.name} seçenekleri</h3>
                                <div className="option-create">
                                    <label className="field">
                                        <span>Grup adı</span>
                                        <input type="text" id="new_group_name" />
                                    </label>
                                    <label className="field field-type">
                                        <span>Seçim tipi</span>
                                        <select id="new_group_type">
                                            <option value="secim">Tekli seçim</option>
                                            <option value="ekstra">Çoklu ekstra</option>
                                        </select>
                                    </label>
                                    <button type="button" className="add-btn-small" onClick={async () => {
                                        const nameInput = document.getElementById('new_group_name');
                                        const typeInput = document.getElementById('new_group_type');
                                        if (!nameInput || !nameInput.value.trim()) {
                                            setDialog({ title: 'Grup adı gerekli', message: 'Gruba bir ad yaz.' });
                                            return;
                                        }
                                        try {
                                            await api.post(`/menu/product/${formData.id}/group`, { name: nameInput.value.trim(), type: typeInput.value });
                                            nameInput.value = '';
                                            fetchData();
                                        } catch (error) {
                                            setDialog({ title: 'Grup açılamadı', message: explainFailure(error) });
                                        }
                                    }}>Grup Aç</button>
                                </div>

                                <div className="groups-container">
                                    {formData.ProductOptionGroups?.length === 0 && <p className="options-empty">Henüz seçenek grubu yok.</p>}
                                    {formData.ProductOptionGroups?.map(group => (
                                        <div key={group.id} className="admin-group-card">
                                            <div className="admin-group-head">
                                                <span>{group.name}</span>
                                                <button type="button" className="del-btn-small" onClick={() => askDelete(
                                                    { title: 'Seçenek grubunu sil', message: `${group.name} ve içindeki seçenekler silinir.` },
                                                    async () => {
                                                        try {
                                                            await api.delete(`/menu/group/${group.id}`);
                                                            fetchData();
                                                        } catch (error) {
                                                            setDialog({ title: 'Silinemedi', message: explainFailure(error) });
                                                        }
                                                    }
                                                )}>✕</button>
                                            </div>
                                            <div className="admin-group-body">
                                                {group.ProductOptions?.map(opt => (
                                                    <div key={opt.id} className="admin-opt-row">
                                                        <span>{opt.name} <strong>+₺{opt.price_diff}</strong></span>
                                                        <button type="button" className="del-btn-small" onClick={async () => {
                                                            try {
                                                                await api.delete(`/menu/option/${opt.id}`);
                                                                fetchData();
                                                            } catch (error) {
                                                                setDialog({ title: 'Silinemedi', message: explainFailure(error) });
                                                            }
                                                        }}>✕</button>
                                                    </div>
                                                ))}
                                                <div className="option-add">
                                                    <label className="field">
                                                        <span>Seçenek</span>
                                                        <input type="text" id={`opt_name_${group.id}`} />
                                                    </label>
                                                    <label className="field field-price">
                                                        <span>Fiyat farkı</span>
                                                        <input type="number" id={`opt_price_${group.id}`} />
                                                    </label>
                                                    <button type="button" className="add-btn-small" onClick={async () => {
                                                        const nameInput = document.getElementById(`opt_name_${group.id}`);
                                                        const priceInput = document.getElementById(`opt_price_${group.id}`);
                                                        if (!nameInput || !nameInput.value.trim()) {
                                                            setDialog({ title: 'Seçenek adı gerekli', message: 'Seçeneğe bir ad yaz.' });
                                                            return;
                                                        }
                                                        try {
                                                            await api.post(`/menu/group/${group.id}/option`, {
                                                                name: nameInput.value.trim(),
                                                                price_diff: priceInput ? (priceInput.value || 0) : 0
                                                            });
                                                            nameInput.value = '';
                                                            if (priceInput) priceInput.value = '';
                                                            fetchData();
                                                        } catch (error) {
                                                            setDialog({ title: 'Eklenemedi', message: explainFailure(error) });
                                                        }
                                                    }}>Ekle</button>
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
            {dialog && (
                <div className="modal-overlay front" onClick={() => setDialog(null)}>
                    <div className="modal-box count-ask-box" onClick={event => event.stopPropagation()}>
                        <h3>{dialog.title}</h3>
                        <p>{dialog.message}</p>
                        <div className="count-ask-actions">
                            {dialog.run ? (
                                <>
                                    <button type="button" className="ghost" onClick={() => setDialog(null)}>Vazgeç</button>
                                    <button type="button" className={dialog.danger ? 'danger' : 'go'} onClick={runDialog}>{dialog.confirmLabel}</button>
                                </>
                            ) : (
                                <button type="button" className="go" onClick={() => setDialog(null)}>Tamam</button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default StockMenu;