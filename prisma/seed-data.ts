/**
 * Reference and sample data for prisma/seed.ts.
 * Store details come from the business's public profile; prices, zones and fees
 * are starting values for the admin to adjust. No customer data is seeded.
 */

export interface CategorySeed {
  name: string;
  description: string;
  isFeatured?: boolean;
  children?: string[];
}

/** Top level mirrors the storefront's category strip; children are subcategories. */
export const CATEGORIES: CategorySeed[] = [
  {
    name: 'Car Seat Covers',
    description: 'Leather, fabric and universal-fit seat covers for comfort and style.',
    isFeatured: true,
    children: ['Full Seat Cover Sets', 'Front Seat Covers', 'Seat Cushions'],
  },
  {
    name: 'Floor Mats',
    description: 'All-weather, 5D/7D and custom-fit floor and trunk mats.',
    isFeatured: true,
    children: ['Rubber Floor Mats', '5D & 7D Floor Mats', 'Trunk Mats'],
  },
  {
    name: 'Steering Wheel Covers',
    description: 'Grip, comfort and a premium feel at the wheel.',
    isFeatured: true,
  },
  {
    name: 'Car Organizers',
    description: 'Boot organisers, seat-back organisers and storage.',
    isFeatured: true,
    children: ['Boot Organizers', 'Seat Back Organizers', 'Tissue Boxes'],
  },
  {
    name: 'Car Electronics',
    description: 'Chargers, phone holders, dash cams and LED accessories.',
    isFeatured: true,
    children: ['Car Chargers', 'Phone Holders', 'Dash Cameras', 'LED Accessories'],
  },
  {
    name: 'Sunshades',
    description: 'Windscreen and window sunshades to keep the cabin cool.',
    isFeatured: true,
  },
  {
    name: 'Exterior Accessories',
    description: 'Mirror covers, window visors, emblems and roof racks.',
    isFeatured: true,
    children: ['Mirror Covers', 'Window Visors', 'Emblems & Badges', 'Roof Racks'],
  },
  {
    name: 'Car Fragrances',
    description: 'Air fresheners, diffusers and humidifiers.',
    isFeatured: true,
    children: ['Air Fresheners', 'Diffusers & Humidifiers'],
  },
  {
    name: 'Interior Accessories',
    description: 'Armrests, cup holders, key covers, bins and more.',
    children: ['Armrests & Consoles', 'Cup Holders & Coasters', 'Key Covers', 'Car Bins'],
  },
  {
    name: 'Tools & Emergency',
    description: 'Jacks, tyre inflators and roadside essentials.',
    children: ['Car Jacks', 'Tyre Inflators'],
  },
];

export const BRANDS = ['Baseus', 'Ugreen', 'Anker', '3M', 'Areon', 'Generic'];

/** Makes and models common on Kenyan roads. Featured = the shop's Instagram highlights. */
export const VEHICLES: Record<string, string[]> = {
  Toyota: [
    'Axio',
    'Corolla',
    'Crown',
    'Fielder',
    'Harrier',
    'Hilux',
    'Land Cruiser',
    'Land Cruiser Prado',
    'Mark X',
    'Noah',
    'Premio',
    'Probox',
    'RAV4',
    'Vitz',
    'Voxy',
  ],
  'Mercedes-Benz': ['A-Class', 'C-Class', 'E-Class', 'S-Class', 'GLC', 'GLE', 'ML'],
  BMW: ['1 Series', '3 Series', '5 Series', 'X1', 'X3', 'X5'],
  Mazda: ['Atenza', 'Axela', 'CX-3', 'CX-5', 'Demio'],
  Mitsubishi: ['ASX', 'L200', 'Lancer', 'Outlander', 'Pajero'],
  Volvo: ['S60', 'XC60', 'XC90'],
  Nissan: ['Juke', 'Navara', 'Note', 'Patrol', 'Sylphy', 'Tiida', 'X-Trail'],
  Subaru: ['Forester', 'Impreza', 'Legacy', 'Outback', 'XV'],
  Honda: ['CR-V', 'Civic', 'Fit', 'Vezel'],
  Volkswagen: ['Golf', 'Passat', 'Polo', 'Tiguan', 'Touareg'],
  Audi: ['A3', 'A4', 'A6', 'Q5', 'Q7'],
  'Land Rover': ['Defender', 'Discovery', 'Range Rover', 'Range Rover Sport'],
  Lexus: ['LX', 'NX', 'RX'],
  Suzuki: ['Jimny', 'Swift', 'Vitara'],
};

export const FEATURED_MAKES = ['Mercedes-Benz', 'Toyota', 'Mitsubishi', 'Volvo', 'BMW', 'Mazda'];

export interface ZoneSeed {
  name: string;
  county: string;
  towns: string[];
  description: string;
  fee: number;
  daysMin: number;
  daysMax: number;
}

/** Starting fees; the admin changes them in the dashboard. */
export const DELIVERY_ZONES: ZoneSeed[] = [
  {
    name: 'Nairobi CBD',
    county: 'Nairobi',
    towns: ['CBD', 'Upper Hill', 'Ngara', 'Pangani'],
    description: 'Same-day delivery within the CBD.',
    fee: 200,
    daysMin: 0,
    daysMax: 1,
  },
  {
    name: 'Nairobi – Westlands & Kilimani',
    county: 'Nairobi',
    towns: ['Westlands', 'Parklands', 'Kilimani', 'Kileleshwa', 'Lavington', 'Hurlingham'],
    description: 'Same or next-day delivery.',
    fee: 300,
    daysMin: 0,
    daysMax: 1,
  },
  {
    name: 'Nairobi – Eastlands & South',
    county: 'Nairobi',
    towns: ['Embakasi', 'South B', 'South C', 'Donholm', 'Buruburu', 'Kasarani', 'Roysambu'],
    description: 'Same or next-day delivery.',
    fee: 350,
    daysMin: 0,
    daysMax: 1,
  },
  {
    name: 'Nairobi Outskirts',
    county: 'Kiambu / Machakos / Kajiado',
    towns: [
      'Ruiru',
      'Thika',
      'Kiambu',
      'Juja',
      'Syokimau',
      'Mlolongo',
      'Kitengela',
      'Rongai',
      'Ngong',
    ],
    description: 'Next-day delivery.',
    fee: 500,
    daysMin: 1,
    daysMax: 2,
  },
  {
    name: 'Upcountry (Courier)',
    county: 'All other counties',
    towns: [],
    description: 'Sent by courier to your town; collect at the courier office.',
    fee: 600,
    daysMin: 1,
    daysMax: 4,
  },
];

export const STORE_SETTINGS = {
  storeName: 'Car Accessories NBO',
  tagline: 'Revamp your ride with premium accessories.',
  phone: '254769294264',
  whatsappNumber: '254769294264',
  address: 'Lois Plaza, Latema Road, Shop A055/A056, 1st Floor, Nairobi',
  city: 'Nairobi',
  pickupAddress: 'Lois Plaza, Latema Road, Shop A055/A056, 1st Floor, Nairobi',
  paymentInstructions:
    'No payment is taken on the website. Our team will call you to confirm your order, then you pay on delivery or at our shop.',
  openingHours: [
    { days: 'Mon–Sat', hours: '8:30 am – 6:30 pm' },
    { days: 'Sun', hours: 'Closed' },
  ],
  socialLinks: { instagram: 'https://www.instagram.com/caraccessoriesnbo' },
  highlights: ['Genuine Products', 'Fast & Reliable Delivery', 'Dedicated Support', 'Easy Returns'],
  metaTitle: 'Car Accessories NBO | Premium Car Accessories in Nairobi, Kenya',
  metaDescription:
    'Seat covers, floor mats, steering wheel covers, organisers, chargers, sunshades and more. Delivery across Kenya.',
};

export const BANNERS = [
  {
    placement: 'HERO' as const,
    kicker: 'Premium Car Accessories',
    title: 'Revamp Your Ride with Style & Comfort',
    subtitle: 'Top-quality car accessories for every driver. Drive better. Look greater.',
    ctaLabel: 'Shop Now',
    ctaLink: '/shop',
  },
  {
    placement: 'PROMO' as const,
    title: 'Drive Smarter with the Best Accessories',
    subtitle: 'Premium quality · Affordable prices · Fast delivery',
    ctaLabel: 'Shop Now',
    ctaLink: '/shop',
  },
];

export interface DemoProduct {
  name: string;
  category: string;
  brand?: string;
  price: number;
  discountPrice?: number;
  stock: number;
  badge?: string;
  featured?: boolean;
  bestSeller?: boolean;
  short: string;
  specs?: Record<string, string>;
  /** Vehicle-specific: [make, model?]. Omitted = universal. */
  fits?: [string, string?][];
}

/** Sample catalogue for the storefront (`--demo`). SKUs start with DEMO- so they can be removed. */
export const DEMO_PRODUCTS: DemoProduct[] = [
  {
    name: 'Premium Seat Covers (Universal Fit)',
    category: 'Full Seat Cover Sets',
    price: 6999,
    discountPrice: 4999,
    stock: 25,
    badge: 'Hot Deal',
    featured: true,
    bestSeller: true,
    short: 'Full 5-seater set in PU leather with red stitching.',
    specs: { Material: 'PU leather', Seats: '5', Colour: 'Black/Red' },
  },
  {
    name: 'Beige Leather Seat Covers (Full Set)',
    category: 'Full Seat Cover Sets',
    price: 8500,
    stock: 12,
    short: 'Breathable leather set in beige for a luxury cabin.',
    specs: { Material: 'PU leather', Seats: '5', Colour: 'Beige' },
  },
  {
    name: 'Memory Foam Seat Cushion',
    category: 'Seat Cushions',
    price: 2200,
    stock: 30,
    short: 'Ergonomic cushion for long drives.',
  },
  {
    name: 'All-Weather Floor Mats (Set of 4)',
    category: 'Rubber Floor Mats',
    price: 3499,
    discountPrice: 2499,
    stock: 40,
    badge: 'Best Seller',
    featured: true,
    bestSeller: true,
    short: 'Deep-groove rubber mats that trap water and mud.',
    specs: { Material: 'Rubber', Pieces: '4' },
  },
  {
    name: '7D Floor Mats – Toyota Mark X',
    category: '5D & 7D Floor Mats',
    price: 9500,
    stock: 6,
    short: 'Custom-fit 7D mats for the Toyota Mark X.',
    fits: [['Toyota', 'Mark X']],
  },
  {
    name: '5D Floor Mats – Toyota Crown',
    category: '5D & 7D Floor Mats',
    price: 8500,
    stock: 5,
    short: 'Custom-fit 5D leather mats for the Toyota Crown.',
    fits: [['Toyota', 'Crown']],
  },
  {
    name: 'Universal Trunk Mat',
    category: 'Trunk Mats',
    price: 2500,
    stock: 18,
    short: 'Trim-to-fit waterproof boot liner.',
  },
  {
    name: 'Steering Wheel Cover (Premium)',
    category: 'Steering Wheel Covers',
    price: 1999,
    discountPrice: 1499,
    stock: 50,
    badge: 'Sale',
    featured: true,
    short: 'Anti-slip leather cover, fits 37–38 cm wheels.',
    specs: { Diameter: '37–38 cm', Material: 'Microfibre leather' },
  },
  {
    name: 'Carbon Fibre Steering Wheel Cover',
    category: 'Steering Wheel Covers',
    price: 1800,
    stock: 22,
    short: 'Sporty carbon-look grip.',
  },
  {
    name: 'Car Boot Organizer (Compact)',
    category: 'Boot Organizers',
    price: 2499,
    discountPrice: 1999,
    stock: 20,
    badge: 'Top Rated',
    featured: true,
    short: 'Foldable organiser with lid and side pockets.',
  },
  {
    name: 'Seat Back Organizer with Tissue Holder',
    category: 'Seat Back Organizers',
    price: 1800,
    stock: 15,
    short: 'Hangs behind the seat; bottle, tissue and tablet pockets.',
  },
  {
    name: 'Luxury Car Tissue Box',
    category: 'Tissue Boxes',
    price: 1500,
    stock: 26,
    short: 'Leather tissue box with chrome trim.',
  },
  {
    name: 'Fast Car Charger (USB-C + USB)',
    category: 'Car Chargers',
    brand: 'Baseus',
    price: 1799,
    discountPrice: 1299,
    stock: 60,
    badge: 'Hot Deal',
    featured: true,
    bestSeller: true,
    short: 'Dual-port fast charging for phones and tablets.',
    specs: { Ports: 'USB-C + USB-A', Output: '30 W' },
  },
  {
    name: 'Magnetic Phone Holder (Dashboard)',
    category: 'Phone Holders',
    brand: 'Ugreen',
    price: 1500,
    stock: 35,
    short: 'Strong magnetic mount, 360° rotation.',
  },
  {
    name: 'Front & Rear Dash Camera',
    category: 'Dash Cameras',
    brand: 'Anker',
    price: 7500,
    stock: 8,
    featured: true,
    short: '1080p front and rear recording with night vision.',
  },
  {
    name: 'LED Cup Coasters – Mercedes-Benz (Pair)',
    category: 'Cup Holders & Coasters',
    price: 1400,
    stock: 30,
    short: 'Colour-changing logo coasters, USB rechargeable.',
    fits: [['Mercedes-Benz']],
  },
  {
    name: 'LED Cup Coasters – Audi (Pair)',
    category: 'Cup Holders & Coasters',
    price: 1400,
    stock: 20,
    short: 'Colour-changing logo coasters, USB rechargeable.',
    fits: [['Audi']],
  },
  {
    name: 'Windscreen Sunshade (Umbrella Type)',
    category: 'Sunshades',
    price: 2000,
    stock: 45,
    featured: true,
    short: 'Opens like an umbrella; stores in the door pocket.',
  },
  {
    name: 'Side Window Sunshades (Set of 2)',
    category: 'Sunshades',
    price: 900,
    stock: 40,
    short: 'Static-cling mesh shades.',
  },
  {
    name: 'Carbon Mirror Covers – BMW 3 Series',
    category: 'Mirror Covers',
    price: 4500,
    stock: 4,
    short: 'Clip-on carbon-look mirror caps.',
    fits: [['BMW', '3 Series']],
  },
  {
    name: 'Window Visors – Toyota Fielder (Set of 4)',
    category: 'Window Visors',
    price: 3200,
    stock: 10,
    short: 'Rain guards for fresh air in the rain.',
    fits: [['Toyota', 'Fielder']],
  },
  {
    name: 'Car Fragrance Diffuser',
    category: 'Diffusers & Humidifiers',
    brand: 'Areon',
    price: 2499,
    discountPrice: 1999,
    stock: 28,
    badge: 'Offer',
    short: 'Aroma humidifier with ambient light.',
  },
  {
    name: 'Crystal Logo Air Freshener',
    category: 'Air Fresheners',
    price: 1999,
    stock: 3,
    short: 'Hanging crystal freshener with logo pendant.',
  },
  {
    name: 'Smart Key Cover – BMW',
    category: 'Key Covers',
    price: 1200,
    stock: 0,
    short: 'Protective key shell.',
    fits: [['BMW']],
  },
  {
    name: 'Leather Armrest Box',
    category: 'Armrests & Consoles',
    price: 6500,
    stock: 7,
    short: 'Centre armrest with storage and USB.',
  },
  {
    name: 'Diamond Car Bin',
    category: 'Car Bins',
    price: 1100,
    stock: 33,
    short: 'Leak-proof bin with lid.',
  },
  {
    name: 'Scissor Car Jack (2 Tonne)',
    category: 'Car Jacks',
    price: 3500,
    stock: 14,
    short: 'Compact jack with speed handle.',
  },
  {
    name: 'Portable Tyre Inflator',
    category: 'Tyre Inflators',
    brand: 'Baseus',
    price: 5500,
    stock: 9,
    featured: true,
    short: 'Digital pressure gauge, auto shut-off.',
  },
];
