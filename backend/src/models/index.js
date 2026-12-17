const sequelize = require('../config/database');

// Modelleri İçeri Al
const Company = require('./Company');
const Branch = require('./Branch');
const BranchStock = require('./BranchStock');
const User = require('./User');
const Table = require('./Table');
const FloorDecoration = require('./FloorDecoration');
const FloorSalon = require('./FloorSalon');
const Category = require('./Category');
const Product = require('./Product');
const ProductOption = require('./ProductOption');
const ProductOptionGroup = require('./ProductOptionGroup');
const Ingredient = require('./Ingredient');
const Recipe = require('./Recipe');
const Order = require('./Order');
const OrderItem = require('./OrderItem');
const OrderPayment = require('./OrderPayment');
const Shift = require('./Shift');
const SystemLog = require('./SystemLog');
const Reservation = require('./Reservation');
const StockCount = require('./StockCount');
const StockCountItem = require('./StockCountItem');
const StockMovement = require('./StockMovement');
const GoodsReceipt = require('./GoodsReceipt');
const GoodsReceiptLine = require('./GoodsReceiptLine');
const PushSubscription = require('./PushSubscription');
const ClientRequest = require('./ClientRequest');
const Station = require('./Station');
const BranchStation = require('./BranchStation');
const ProductStation = require('./ProductStation');
const UserStation = require('./UserStation');
const OrderTicket = require('./OrderTicket');
const Printer = require('./Printer');
const PrinterStation = require('./PrinterStation');
const PrintJob = require('./PrintJob');

// ---------------- İLİŞKİLER (RELATIONS) ----------------

Company.hasMany(Branch, { foreignKey: 'company_id' });
Branch.belongsTo(Company, { foreignKey: 'company_id' });

Company.hasMany(User, { foreignKey: 'company_id' });
User.belongsTo(Company, { foreignKey: 'company_id' });

Branch.hasMany(User, { foreignKey: 'branch_id' });
User.belongsTo(Branch, { foreignKey: 'branch_id' });

Company.hasMany(Category, { foreignKey: 'company_id' });
Category.belongsTo(Company, { foreignKey: 'company_id' });

Company.hasMany(Product, { foreignKey: 'company_id' });
Product.belongsTo(Company, { foreignKey: 'company_id' });

Company.hasMany(Ingredient, { foreignKey: 'company_id' });
Ingredient.belongsTo(Company, { foreignKey: 'company_id' });

Branch.hasMany(Table, { foreignKey: 'branch_id' });
Table.belongsTo(Branch, { foreignKey: 'branch_id' });

Branch.hasMany(FloorDecoration, { foreignKey: 'branch_id' });
FloorDecoration.belongsTo(Branch, { foreignKey: 'branch_id' });

Branch.hasMany(FloorSalon, { foreignKey: 'branch_id' });
FloorSalon.belongsTo(Branch, { foreignKey: 'branch_id' });
FloorSalon.hasMany(Table, { foreignKey: 'salon_id' });
Table.belongsTo(FloorSalon, { foreignKey: 'salon_id' });
FloorSalon.hasMany(FloorDecoration, { foreignKey: 'salon_id' });
FloorDecoration.belongsTo(FloorSalon, { foreignKey: 'salon_id' });

Branch.hasMany(Order, { foreignKey: 'branch_id' });
Order.belongsTo(Branch, { foreignKey: 'branch_id' });

Branch.hasMany(OrderItem, { foreignKey: 'branch_id' });
OrderItem.belongsTo(Branch, { foreignKey: 'branch_id' });

Branch.hasMany(SystemLog, { foreignKey: 'branch_id' });
SystemLog.belongsTo(Branch, { foreignKey: 'branch_id' });

Branch.hasMany(Shift, { foreignKey: 'branch_id' });
Shift.belongsTo(Branch, { foreignKey: 'branch_id' });

Branch.hasMany(BranchStock, { foreignKey: 'branch_id' });
BranchStock.belongsTo(Branch, { foreignKey: 'branch_id' });

Ingredient.hasMany(BranchStock, { foreignKey: 'ingredient_id' });
BranchStock.belongsTo(Ingredient, { foreignKey: 'ingredient_id' });

// Kategori <-> Ürün İlişkisi (1 Kategori -> Çoklu Ürün)
Category.hasMany(Product, { foreignKey: 'category_id' });
Product.belongsTo(Category, { foreignKey: 'category_id' });

// Masa <-> Adisyon İlişkisi
Table.hasMany(Order, { foreignKey: 'table_id' });
Order.belongsTo(Table, { foreignKey: 'table_id' });

Branch.hasMany(Reservation, { foreignKey: 'branch_id' });
Reservation.belongsTo(Branch, { foreignKey: 'branch_id' });
Table.hasMany(Reservation, { foreignKey: 'table_id', constraints: false });
Reservation.belongsTo(Table, { foreignKey: 'table_id', constraints: false });

// Personel <-> Adisyon İlişkisi (Adisyonu Hangi Garson/Kasa Açtı)
User.hasMany(Order, { foreignKey: 'user_id' });
Order.belongsTo(User, { foreignKey: 'user_id' });

// Adisyon <-> Sipariş Kalemleri İlişkisi
Order.hasMany(OrderItem, { foreignKey: 'order_id' });
OrderItem.belongsTo(Order, { foreignKey: 'order_id' });

Order.hasMany(OrderPayment, { foreignKey: 'order_id' });
OrderPayment.belongsTo(Order, { foreignKey: 'order_id' });
Branch.hasMany(OrderPayment, { foreignKey: 'branch_id' });
OrderPayment.belongsTo(Branch, { foreignKey: 'branch_id' });

// Ürün <-> Sipariş Kalemleri İlişkisi
Product.hasMany(OrderItem, { foreignKey: 'product_id' });
OrderItem.belongsTo(Product, { foreignKey: 'product_id' });

Product.hasMany(ProductOption, { foreignKey: 'product_id' });
ProductOption.belongsTo(Product, { foreignKey: 'product_id' });

// Seçenek <-> Ekstra Reçete İlişkisi Eklendi
ProductOption.hasMany(Recipe, { foreignKey: 'option_id', onDelete: 'CASCADE' });
Recipe.belongsTo(ProductOption, { foreignKey: 'option_id' });

Recipe.belongsTo(Ingredient, { foreignKey: 'ingredient_id' });
Ingredient.hasMany(Recipe, { foreignKey: 'ingredient_id' });

Recipe.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(Recipe, { foreignKey: 'product_id' });

Product.hasMany(ProductOptionGroup, { foreignKey: 'product_id', onDelete: 'CASCADE' });
ProductOptionGroup.belongsTo(Product, { foreignKey: 'product_id' });

ProductOptionGroup.hasMany(ProductOption, { foreignKey: 'option_group_id', onDelete: 'CASCADE' });
ProductOption.belongsTo(ProductOptionGroup, { foreignKey: 'option_group_id' });

// Sipariş Kalemi <-> Personel İlişkisi (Siparişi hangi garson girdi?)
User.hasMany(OrderItem, { foreignKey: 'user_id' });
OrderItem.belongsTo(User, { foreignKey: 'user_id' });

User.hasMany(OrderPayment, { foreignKey: 'user_id' });
OrderPayment.belongsTo(User, { foreignKey: 'user_id' });

Branch.hasMany(StockCount, { foreignKey: 'branch_id' });
StockCount.belongsTo(Branch, { foreignKey: 'branch_id' });
User.hasMany(StockCount, { foreignKey: 'started_by', as: 'StartedCounts' });
StockCount.belongsTo(User, { foreignKey: 'started_by', as: 'Starter' });
User.hasMany(StockCount, { foreignKey: 'approved_by', as: 'ApprovedCounts' });
StockCount.belongsTo(User, { foreignKey: 'approved_by', as: 'Approver' });

StockCount.hasMany(StockCountItem, { foreignKey: 'stock_count_id' });
StockCountItem.belongsTo(StockCount, { foreignKey: 'stock_count_id' });
Ingredient.hasMany(StockCountItem, { foreignKey: 'ingredient_id' });
StockCountItem.belongsTo(Ingredient, { foreignKey: 'ingredient_id' });
User.hasMany(StockCountItem, { foreignKey: 'counted_by', as: 'CountedItems' });
StockCountItem.belongsTo(User, { foreignKey: 'counted_by', as: 'Counter' });

Branch.hasMany(StockMovement, { foreignKey: 'branch_id' });
StockMovement.belongsTo(Branch, { foreignKey: 'branch_id' });
Ingredient.hasMany(StockMovement, { foreignKey: 'ingredient_id' });
StockMovement.belongsTo(Ingredient, { foreignKey: 'ingredient_id' });
User.hasMany(StockMovement, { foreignKey: 'user_id' });
StockMovement.belongsTo(User, { foreignKey: 'user_id' });

Branch.hasMany(GoodsReceipt, { foreignKey: 'branch_id' });
GoodsReceipt.belongsTo(Branch, { foreignKey: 'branch_id' });
User.hasMany(GoodsReceipt, { foreignKey: 'created_by', as: 'CreatedReceipts' });
GoodsReceipt.belongsTo(User, { foreignKey: 'created_by', as: 'ReceiptCreator' });
User.hasMany(GoodsReceipt, { foreignKey: 'approved_by', as: 'ApprovedReceipts' });
GoodsReceipt.belongsTo(User, { foreignKey: 'approved_by', as: 'ReceiptApprover' });
GoodsReceipt.hasMany(GoodsReceiptLine, { foreignKey: 'goods_receipt_id', as: 'Lines' });
GoodsReceiptLine.belongsTo(GoodsReceipt, { foreignKey: 'goods_receipt_id', as: 'Receipt' });
Ingredient.hasMany(GoodsReceiptLine, { foreignKey: 'ingredient_id' });
GoodsReceiptLine.belongsTo(Ingredient, { foreignKey: 'ingredient_id' });

User.hasMany(PushSubscription, { foreignKey: 'user_id' });
PushSubscription.belongsTo(User, { foreignKey: 'user_id' });

Company.hasMany(Station, { foreignKey: 'company_id' });
Station.belongsTo(Company, { foreignKey: 'company_id' });

Branch.hasMany(BranchStation, { foreignKey: 'branch_id' });
BranchStation.belongsTo(Branch, { foreignKey: 'branch_id' });
Station.hasMany(BranchStation, { foreignKey: 'station_id' });
BranchStation.belongsTo(Station, { foreignKey: 'station_id' });

Product.belongsToMany(Station, { through: ProductStation, foreignKey: 'product_id', otherKey: 'station_id', as: 'Stations' });
Station.belongsToMany(Product, { through: ProductStation, foreignKey: 'station_id', otherKey: 'product_id', as: 'Products' });

User.belongsToMany(Station, { through: UserStation, foreignKey: 'user_id', otherKey: 'station_id', as: 'Stations' });
Station.belongsToMany(User, { through: UserStation, foreignKey: 'station_id', otherKey: 'user_id', as: 'Staff' });
UserStation.belongsTo(User, { foreignKey: 'user_id' });
UserStation.belongsTo(Station, { foreignKey: 'station_id' });
ProductStation.belongsTo(Product, { foreignKey: 'product_id' });
ProductStation.belongsTo(Station, { foreignKey: 'station_id' });

OrderItem.hasMany(OrderTicket, { foreignKey: 'order_item_id' });
OrderTicket.belongsTo(OrderItem, { foreignKey: 'order_item_id' });
Station.hasMany(OrderTicket, { foreignKey: 'station_id' });
OrderTicket.belongsTo(Station, { foreignKey: 'station_id' });
Branch.hasMany(OrderTicket, { foreignKey: 'branch_id' });
OrderTicket.belongsTo(Branch, { foreignKey: 'branch_id' });

Branch.hasMany(Printer, { foreignKey: 'branch_id' });
Printer.belongsTo(Branch, { foreignKey: 'branch_id' });
Printer.belongsToMany(Station, { through: PrinterStation, foreignKey: 'printer_id', otherKey: 'station_id', as: 'Stations' });
Station.belongsToMany(Printer, { through: PrinterStation, foreignKey: 'station_id', otherKey: 'printer_id', as: 'Printers' });
PrinterStation.belongsTo(Printer, { foreignKey: 'printer_id' });
PrinterStation.belongsTo(Station, { foreignKey: 'station_id' });

Branch.hasMany(PrintJob, { foreignKey: 'branch_id' });
PrintJob.belongsTo(Branch, { foreignKey: 'branch_id' });
OrderTicket.hasMany(PrintJob, { foreignKey: 'order_ticket_id' });
PrintJob.belongsTo(OrderTicket, { foreignKey: 'order_ticket_id' });
Printer.hasMany(PrintJob, { foreignKey: 'printer_id' });
PrintJob.belongsTo(Printer, { foreignKey: 'printer_id' });

// Tüm modelleri dışarı aktar
module.exports = {
    sequelize,
    Company,
    Branch,
    BranchStock,
    User,
    Table,
    FloorDecoration,
    FloorSalon,
    Category,
    Product,
    ProductOption,
    ProductOptionGroup,
    Ingredient,
    Recipe,
    Order,
    OrderItem,
    OrderPayment,
    Shift,
    SystemLog,
    Reservation,
    StockCount,
    StockCountItem,
    StockMovement,
    GoodsReceipt,
    GoodsReceiptLine,
    PushSubscription,
    ClientRequest,
    Station,
    BranchStation,
    ProductStation,
    UserStation,
    OrderTicket,
    Printer,
    PrinterStation,
    PrintJob
};