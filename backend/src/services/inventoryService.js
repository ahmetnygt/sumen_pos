const { Ingredient, Recipe, Product, ProductOption, BranchStock } = require('../models');

exports.getAllIngredients = async (companyId, branchId) => {
    const ingredients = await Ingredient.findAll({
        where: { company_id: companyId },
        order: [['name', 'ASC']]
    });
    const stocks = await BranchStock.findAll({ where: { branch_id: branchId } });
    const byIngredient = new Map(stocks.map(s => [s.ingredient_id, s]));
    return ingredients.map(ing => {
        const json = ing.toJSON();
        const row = byIngredient.get(ing.id);
        json.stock_amount = row ? parseFloat(row.stock_amount) : 0;
        json.avg_unit_cost = row && row.avg_unit_cost != null && row.avg_unit_cost !== ''
            ? Number(row.avg_unit_cost)
            : null;
        return json;
    });
};

function catalogFields(data) {
    const { stock_amount, avg_unit_cost, ...catalog } = data;
    delete catalog.stock_amount;
    delete catalog.avg_unit_cost;
    if (Object.prototype.hasOwnProperty.call(data, 'pack_size')) {
        if (data.pack_size === '' || data.pack_size == null) catalog.pack_size = null;
        else {
            const size = Number(data.pack_size);
            if (!Number.isFinite(size) || size <= 0) throw new Error('Paket boyutu pozitif olmalıdır.');
            catalog.pack_size = Math.round((size + Number.EPSILON) * 100) / 100;
        }
    }
    if (Object.prototype.hasOwnProperty.call(data, 'zone')) {
        const zone = String(data.zone || '').trim();
        catalog.zone = zone ? zone.slice(0, 40) : null;
    }
    return catalog;
}

exports.createIngredient = async (data, branchId) => {
    const stockAmount = data.stock_amount;
    const catalog = catalogFields(data);
    const ingredient = await Ingredient.create(catalog);
    await BranchStock.create({
        branch_id: branchId,
        ingredient_id: ingredient.id,
        stock_amount: stockAmount || 0
    });
    return { ...ingredient.toJSON(), stock_amount: parseFloat(stockAmount || 0), avg_unit_cost: null };
};

exports.updateIngredient = async (id, data, companyId, branchId) => {
    const ingredient = await Ingredient.findOne({ where: { id, company_id: companyId } });
    if (!ingredient) throw new Error('Hammadde bulunamadı.');

    const stockAmount = data.stock_amount;
    const catalog = catalogFields(data);
    await ingredient.update(catalog);
    if (stockAmount !== undefined) {
        const [row] = await BranchStock.findOrCreate({
            where: { branch_id: branchId, ingredient_id: ingredient.id },
            defaults: { stock_amount: 0 }
        });
        await row.update({ stock_amount: stockAmount });
    }
    const row = await BranchStock.findOne({ where: { branch_id: branchId, ingredient_id: ingredient.id } });
    return {
        ...ingredient.toJSON(),
        stock_amount: row ? parseFloat(row.stock_amount) : 0,
        avg_unit_cost: row && row.avg_unit_cost != null && row.avg_unit_cost !== '' ? Number(row.avg_unit_cost) : null
    };
};

exports.deleteIngredient = async (id, companyId) => {
    const ingredient = await Ingredient.findOne({ where: { id, company_id: companyId } });
    if (!ingredient) throw new Error('Hammadde bulunamadı.');
    const recipeCount = await Recipe.count({ where: { ingredient_id: id } });
    if (recipeCount > 0) {
        throw new Error('Bu hammadde bazı ürünlerin formülünde kullanılıyor! Önce formüllerden çıkarın.');
    }
    await BranchStock.destroy({ where: { ingredient_id: id } });
    return await ingredient.destroy();
};

exports.getRecipeByProduct = async (productId, companyId) => {
    const product = await Product.findOne({ where: { id: productId, company_id: companyId } });
    if (!product) throw new Error('Ürün bulunamadı.');

    const recipes = await Recipe.findAll({
        where: { product_id: productId },
        include: [
            { model: Ingredient, attributes: ['id', 'name', 'unit'] },
            { model: ProductOption, attributes: ['id', 'name'] }
        ]
    });

    return recipes.map(r => ({
        recipe_id: r.id,
        ingredient_id: r.Ingredient?.id,
        name: r.Ingredient?.name,
        unit: r.Ingredient?.unit,
        amount_used: r.amount_used,
        option_id: r.option_id,
        option_name: r.ProductOption ? r.ProductOption.name : null
    }));
};

exports.addIngredientToRecipe = async (data, companyId) => {
    const product = await Product.findOne({ where: { id: data.product_id, company_id: companyId } });
    const ingredient = await Ingredient.findOne({ where: { id: data.ingredient_id, company_id: companyId } });
    if (!product || !ingredient) throw new Error('Ürün veya hammadde bu firmaya ait değil.');

    const optionId = data.option_id ? parseInt(data.option_id) : null;
    const existing = await Recipe.findOne({
        where: {
            product_id: data.product_id,
            ingredient_id: data.ingredient_id,
            option_id: optionId
        }
    });
    if (existing) throw new Error('Bu hammadde bu seçenekte zaten var!');

    return await Recipe.create({
        product_id: data.product_id,
        ingredient_id: data.ingredient_id,
        option_id: optionId,
        amount_used: data.amount_used
    });
};

exports.removeIngredientFromRecipe = async (recipeId, companyId) => {
    const recipe = await Recipe.findByPk(recipeId, { include: [Product] });
    if (!recipe || recipe.Product?.company_id !== companyId) throw new Error('Reçete bulunamadı.');
    return await recipe.destroy();
};
