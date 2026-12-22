import mongoose from "mongoose";

import { connectDb } from "../config/db.js";
import { Area } from "../models/area.js";
import { Category } from "../models/category.js";
import { RecyclingCenter } from "../models/recycling-center.js";

/** Sample data. Each collection is filled only when it is empty. */
const img = (t: string, c: string) => `https://placehold.co/600x400/${c}/ffffff?text=${encodeURIComponent(t)}`;

const categories = [
  { name: "Plastic", pricePerKg: 25, color: "2563eb", examples: ["Bottles", "Containers", "Bags"], description: "Clean plastic bottles, containers and packaging that can be recycled." },
  { name: "Paper", pricePerKg: 12, color: "ca8a04", examples: ["Newspapers", "Cardboard", "Books"], description: "Newspapers, cardboard, office paper and old books." },
  { name: "Glass", pricePerKg: 8, color: "0d9488", examples: ["Bottles", "Jars"], description: "Glass bottles and jars. Please keep them unbroken." },
  { name: "Metal", pricePerKg: 40, color: "475569", examples: ["Cans", "Iron", "Aluminium"], description: "Aluminium cans, iron scrap and other metal items." },
  { name: "E-waste", pricePerKg: 60, color: "7c3aed", examples: ["Phones", "Chargers", "Batteries"], description: "Old phones, chargers, cables and small electronics." },
  { name: "Organic", pricePerKg: 3, color: "16a34a", examples: ["Food scraps", "Garden waste"], description: "Kitchen and garden waste suitable for composting." },
  { name: "Textile", pricePerKg: 10, color: "db2777", examples: ["Clothes", "Fabric"], description: "Old clothes, fabric and household textiles." },
];

const areas = [
  { name: "Satkhira Sadar", city: "Satkhira", description: "Satkhira town and nearby wards." },
  { name: "Khulna Sadar", city: "Khulna", description: "Khulna city central area." },
  { name: "Mirpur", city: "Dhaka", description: "Mirpur 1 to 14 and surroundings." },
  { name: "Dhanmondi", city: "Dhaka", description: "Dhanmondi residential and commercial area." },
];

const centers = [
  { name: "Green Cycle Plant", location: "Khulna" },
  { name: "Eco Process Center", location: "Dhaka" },
];

await connectDb();
if ((await Category.countDocuments()) === 0) {
  await Category.insertMany(categories.map(({ color, ...c }) => ({ ...c, image: img(c.name, color) })));
  console.log("Seeded categories");
} else console.log("Categories already exist - skipped");
if ((await Area.countDocuments()) === 0) { await Area.insertMany(areas); console.log("Seeded areas"); } else console.log("Areas already exist - skipped");
if ((await RecyclingCenter.countDocuments()) === 0) { await RecyclingCenter.insertMany(centers); console.log("Seeded recycling centers"); } else console.log("Recycling centers already exist - skipped");
await mongoose.disconnect();
