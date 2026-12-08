"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEMO_MENU = exports.DEMO_MENU_ENABLED = void 0;
exports.seedDemoMenu = seedDemoMenu;
// ─────────────────────────────────────────────────────────────────────────────────────────────
// TEMPORARY: a ready-made demo menu for the copy handed to a customer.
// On the very first run (a new restaurant with no products yet) these categories and items are
// added once, so the program opens with a full menu. The customer can edit or delete any of them.
// To remove it: set DEMO_MENU_ENABLED to false (or delete this file and its call in local-backend.ts).
// ─────────────────────────────────────────────────────────────────────────────────────────────
exports.DEMO_MENU_ENABLED = true;
const S = (small, medium, large) => [
    { name: 'صغير', price: small }, { name: 'وسط', price: medium }, { name: 'كبير', price: large },
];
const SANDWICH_ADDONS = [{ name: 'جبنة شيدر', price: 15 }, { name: 'صوص زيادة', price: 5 }, { name: 'بطاطس', price: 15 }];
const PIZZA_ADDONS = [{ name: 'جبنة موتزاريلا زيادة', price: 25 }, { name: 'زيتون', price: 10 }, { name: 'فلفل ألوان', price: 10 }];
const DRINK_ADDONS = [{ name: 'شوت إسبريسو زيادة', price: 15 }, { name: 'لبن زيادة', price: 5 }];
exports.DEMO_MENU = [
    {
        name: 'وجبات', color: '#dc2626', items: [
            { name: 'وجبة فراخ بانيه', price: 165, add_ons: [{ name: 'أرز زيادة', price: 20 }, { name: 'سلطة زيادة', price: 15 }] },
            { name: 'وجبة ربع فرخة مشوية', price: 140 },
            { name: 'وجبة نص فرخة مشوية', price: 220 },
            { name: 'وجبة كفتة', price: 190 },
            { name: 'وجبة شيش طاووق', price: 175 },
            { name: 'وجبة كبدة إسكندراني', price: 150 },
            { name: 'وجبة سمك فيليه', price: 185 },
            { name: 'وجبة استربس', price: 170 },
        ],
    },
    {
        name: 'سندوتشات', color: '#ea580c', items: [
            { name: 'شاورما فراخ', price: 75, sizes: [{ name: 'عادي', price: 75 }, { name: 'سوبر', price: 105 }], add_ons: SANDWICH_ADDONS },
            { name: 'شاورما لحمة', price: 95, sizes: [{ name: 'عادي', price: 95 }, { name: 'سوبر', price: 130 }], add_ons: SANDWICH_ADDONS },
            { name: 'كريسبي', price: 85, add_ons: SANDWICH_ADDONS },
            { name: 'زنجر', price: 90, add_ons: SANDWICH_ADDONS },
            { name: 'كفتة', price: 70, add_ons: SANDWICH_ADDONS },
            { name: 'كبدة', price: 55, add_ons: SANDWICH_ADDONS },
            { name: 'سجق', price: 55, add_ons: SANDWICH_ADDONS },
            { name: 'فاهيتا فراخ', price: 95, add_ons: SANDWICH_ADDONS },
            { name: 'هوت دوج', price: 60, add_ons: SANDWICH_ADDONS },
        ],
    },
    {
        name: 'برجر', color: '#b45309', items: [
            { name: 'برجر كلاسيك', price: 110, add_ons: SANDWICH_ADDONS },
            { name: 'تشيز برجر', price: 125, add_ons: SANDWICH_ADDONS },
            { name: 'دبل برجر', price: 170, add_ons: SANDWICH_ADDONS },
            { name: 'برجر مشروم', price: 140, add_ons: SANDWICH_ADDONS },
            { name: 'برجر فراخ', price: 105, add_ons: SANDWICH_ADDONS },
            { name: 'سماش برجر', price: 150, add_ons: SANDWICH_ADDONS },
        ],
    },
    {
        name: 'بيتزا', color: '#be123c', items: [
            { name: 'بيتزا مارجريتا', price: 120, sizes: S(120, 160, 200), add_ons: PIZZA_ADDONS },
            { name: 'بيتزا خضروات', price: 125, sizes: S(125, 165, 205), add_ons: PIZZA_ADDONS },
            { name: 'بيتزا بيبروني', price: 150, sizes: S(150, 195, 240), add_ons: PIZZA_ADDONS },
            { name: 'بيتزا فراخ رانش', price: 155, sizes: S(155, 200, 245), add_ons: PIZZA_ADDONS },
            { name: 'بيتزا سجق', price: 140, sizes: S(140, 185, 230), add_ons: PIZZA_ADDONS },
            { name: 'بيتزا سي فود', price: 190, sizes: S(190, 240, 290), add_ons: PIZZA_ADDONS },
            { name: 'بيتزا مكس جبن', price: 160, sizes: S(160, 205, 250), add_ons: PIZZA_ADDONS },
        ],
    },
    {
        name: 'مشويات', color: '#7c2d12', items: [
            { name: 'كفتة بالكيلو', price: 520 },
            { name: 'كباب بالكيلو', price: 780 },
            { name: 'ريش ضاني بالكيلو', price: 850 },
            { name: 'فرخة مشوية كاملة', price: 380 },
            { name: 'طرب', price: 600 },
            { name: 'مشكل مشويات', price: 450 },
        ],
    },
    {
        name: 'مقبلات وسلطات', color: '#16a34a', items: [
            { name: 'بطاطس محمرة', price: 35, sizes: S(35, 50, 65) },
            { name: 'بطاطس بالجبنة', price: 60 },
            { name: 'أصابع موتزاريلا', price: 85 },
            { name: 'أونيون رينج', price: 55 },
            { name: 'سلطة خضرا', price: 30 },
            { name: 'سلطة سيزر', price: 90 },
            { name: 'طحينة', price: 20 },
            { name: 'بابا غنوج', price: 30 },
            { name: 'رز بسمتي', price: 35 },
        ],
    },
    {
        name: 'مشروبات ساخنة', color: '#78350f', items: [
            { name: 'شاي', price: 20 },
            { name: 'شاي بلبن', price: 30 },
            { name: 'قهوة تركي', price: 30, sizes: [{ name: 'سنجل', price: 30 }, { name: 'دبل', price: 45 }] },
            { name: 'إسبريسو', price: 40, sizes: [{ name: 'سنجل', price: 40 }, { name: 'دبل', price: 55 }] },
            { name: 'كابتشينو', price: 60, sizes: S(55, 65, 75), add_ons: DRINK_ADDONS },
            { name: 'لاتيه', price: 65, sizes: S(60, 70, 80), add_ons: DRINK_ADDONS },
            { name: 'هوت شوكليت', price: 65 },
            { name: 'نسكافيه', price: 40 },
            { name: 'ينسون', price: 20 },
        ],
    },
    {
        name: 'عصائر ومشروبات باردة', color: '#0891b2', items: [
            { name: 'عصير برتقال', price: 45, sizes: S(40, 50, 60) },
            { name: 'عصير مانجو', price: 55, sizes: S(50, 60, 70) },
            { name: 'عصير فراولة', price: 50, sizes: S(45, 55, 65) },
            { name: 'ليمون نعناع', price: 40 },
            { name: 'جوافة باللبن', price: 50 },
            { name: 'ميلك شيك', price: 75, add_ons: [{ name: 'آيس كريم زيادة', price: 15 }] },
            { name: 'آيس كوفي', price: 65 },
            { name: 'كوكاكولا', price: 25 },
            { name: 'سبرايت', price: 25 },
            { name: 'مياه معدنية', price: 10, sizes: [{ name: 'صغيرة', price: 10 }, { name: 'كبيرة', price: 15 }] },
        ],
    },
    {
        name: 'حلويات', color: '#a21caf', items: [
            { name: 'أم علي', price: 60 },
            { name: 'رز بلبن', price: 35 },
            { name: 'كنافة بالمانجو', price: 85 },
            { name: 'وافل', price: 70, add_ons: [{ name: 'نوتيلا', price: 20 }, { name: 'آيس كريم', price: 15 }] },
            { name: 'كريب نوتيلا', price: 75 },
            { name: 'تشيز كيك', price: 90 },
            { name: 'آيس كريم', price: 40, sizes: [{ name: 'بولة', price: 25 }, { name: '2 بولة', price: 40 }, { name: '3 بولة', price: 55 }] },
        ],
    },
];
/** Adds the demo menu for a new restaurant; returns how many products were added. */
function seedDemoMenu(insert, restaurantId) {
    let count = 0;
    exports.DEMO_MENU.forEach((section, order) => {
        const category = insert('Category', { name: section.name, icon: 'utensils', color: section.color, sort_order: order + 1, active: true, restaurant_id: restaurantId });
        for (const item of section.items) {
            insert('Product', {
                name: item.name, barcode: '', category_id: category.id, price: item.price, cost: 0, stock: 0, min_stock: 0,
                unit: 'قطعة', stock_type: 'none', color: section.color, image: '', gallery: [],
                sizes: item.sizes ?? [], add_ons: (item.add_ons ?? []).map((a) => ({ ...a, active: true })), active: true, restaurant_id: restaurantId,
            });
            count++;
        }
    });
    return count;
}
