import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import StockCountPanel from '../components/StockCountPanel';
import './StockMenu.css';

function readUser() {
    try {
        return JSON.parse(localStorage.getItem('user') || 'null');
    } catch {
        return null;
    }
}

export default function StockCountPage() {
    const navigate = useNavigate();
    const [ingredients, setIngredients] = useState([]);
    const allowed = readUser()?.role === 'Admin';

    useEffect(() => {
        if (!allowed) {
            navigate('/dashboard');
            return undefined;
        }
        api.get('/inventory/ingredients')
            .then(res => setIngredients(res.data || []))
            .catch(() => setIngredients([]));
        return undefined;
    }, [allowed, navigate]);

    if (!allowed) return null;

    return (
        <div className="stock-menu-layout">
            <header className="stock-header">
                <div className="header-left">
                    <button type="button" onClick={() => navigate('/admin')} className="back-btn">⬅ Geri</button>
                    <h2>SAYIM</h2>
                </div>
            </header>
            <main className="stock-content">
                <StockCountPanel ingredients={ingredients} mode="entry" />
            </main>
        </div>
    );
}
