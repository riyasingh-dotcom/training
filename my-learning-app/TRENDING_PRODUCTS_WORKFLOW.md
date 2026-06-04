# Trending Products — Complete Workflow

---

## 1. Project Structure (Files Involved)

```
my-learning-app/
│
├── app/
│   ├── routes/
│   │   ├── app.jsx                        ← Navigation layout (added "Trending Products" link)
│   │   └── app.trending-products.jsx      ← Main page: loader + action + UI component
│   │
│   └── utils/
│       └── trends.server.js               ← Google Trends API + matching logic
│
└── TRENDING_PRODUCTS_WORKFLOW.md          ← This file
```

---

## 2. How a Shopify Embedded App Works (Foundation)

Before diving into code, understand this:

```
┌─────────────────────────────────────────┐
│           Shopify Admin Panel           │
│                                         │
│   Left Sidebar       Embedded iFrame   │
│   ┌──────────┐       ┌───────────────┐ │
│   │ Home     │       │               │ │
│   │ Orders   │       │  YOUR APP     │ │
│   │ Products │       │  runs here    │ │
│   │ ─────────│       │  (React       │ │
│   │ Apps     │       │   Router)     │ │
│   │  └ my-app│       │               │ │
│   │    ├Home │       └───────────────┘ │
│   │    ├Add. │                         │
│   │    └Trend│                         │
│   └──────────┘                         │
└─────────────────────────────────────────┘

Your app = a separate Node.js server running locally
           tunneled to Shopify via Shopify CLI (cloudflare tunnel)
```

Every page load in your app goes:
```
Browser → Shopify Admin iframe → Tunnel → Your Node.js server → Back to browser
```

---

## 3. Authentication Flow (happens on EVERY request)

```
User navigates to /app/trending-products
            │
            ▼
┌─────────────────────────────────────────────────────┐
│  app.jsx LOADER runs first (parent layout route)    │
│                                                     │
│  await authenticate.admin(request)                  │
│       │                                             │
│       ├── Checks session token in request headers   │
│       ├── Valid?  → continues to child route        │
│       └── Invalid? → redirects to /auth/login       │
└─────────────────────────────────────────────────────┘
            │
            ▼
┌─────────────────────────────────────────────────────┐
│  app.trending-products.jsx LOADER runs second       │
│                                                     │
│  const { admin } = await authenticate.admin(request)│
│       │                                             │
│       └── Returns "admin" client with valid token   │
│           Used to call Shopify Admin GraphQL API    │
└─────────────────────────────────────────────────────┘

KEY POINT: authenticate.admin() is called TWICE per request
           (once in parent app.jsx, once in child route)
           This is intentional — parent just guards, child gets the admin client
```

---

## 4. Page Load Flow (GET Request)

```
User opens "Trending Products" page
            │
            ▼
     LOADER runs on server
     ═══════════════════════════════════════════════════

     STEP 1: Authenticate
     ─────────────────────
     const { admin } = await authenticate.admin(request)
     → Gets a valid Shopify Admin API client


     STEP 2: Fetch all products from Shopify
     ────────────────────────────────────────
     admin.graphql(`
       query {
         products(first: 250) {
           edges {
             node {
               id, title, status,
               priceRangeV2 { minVariantPrice { amount, currencyCode } }
             }
           }
         }
       }
     `)
     → Calls Shopify Admin GraphQL API
     → Returns up to 250 products from the store
     → Unwrap: json.data.products.edges.map(e => e.node)


     STEP 3: Fetch trending keywords
     ────────────────────────────────
     await getTrendingKeywords("IN")

     Inside getTrendingKeywords():
       → Calls googleTrends.dailyTrends({ trendDate: new Date(), geo: "IN" })
       → Google returns raw JSON string
       → Parse it → extract trendingSearches array
       → Map to [{ keyword: "...", score: 100 }, { keyword: "...", score: 96 }, ...]
       → If API fails → return MOCK_TRENDS_INDIA (fallback)


     STEP 4: Match products with trends
     ────────────────────────────────────
     matchProductsWithTrends(products, trends)

     Algorithm:
       FOR each product:
         titleLower = product.title.toLowerCase()
         FOR each trend (sorted by score DESC):
           words = trend.keyword.split(" ")          → ["wireless", "earphones"]
           IF any word found in titleLower:
             → MATCH! Save product + keyword + score
             → BREAK (only one keyword per product)

       Sort matched products by trendScore DESC
       Return matched array


     STEP 5: Return data to component
     ──────────────────────────────────
     return { trendingProducts: [...], loaderError: null }

     ═══════════════════════════════════════════════════
            │
            ▼
     COMPONENT renders on client (browser)
     → useLoaderData() receives { trendingProducts }
     → If trendingProducts.length === 0 → shows empty state
     → If trendingProducts.length > 0  → renders table
```

---

## 5. "Generate Sample Products" Flow (POST Request)

```
User clicks "Generate Sample Products" button
            │
            ▼
     fetcher.submit({}, { method: "POST" })
     → useFetcher sends a POST to the same route
     → fetcher.state = "submitting" → button shows loading spinner
            │
            ▼
     ACTION runs on server
     ═══════════════════════════════════════════════════

     FOR each of 10 SAMPLE_PRODUCTS (sequential, not parallel):

       ┌─────────────────────────────────────────────────┐
       │  STEP 1: Create the product                     │
       │                                                 │
       │  productCreate(product: {                       │
       │    title: "Bluetooth Wireless Earphones Pro",   │
       │    status: "ACTIVE"                             │
       │  })                                             │
       │  → Returns: product.id + default variant.id    │
       │  → Always check userErrors[] in response!       │
       └─────────────────────────────────────────────────┘
                         │
                         ▼
       ┌─────────────────────────────────────────────────┐
       │  STEP 2: Set price on default variant           │
       │                                                 │
       │  productVariantsBulkUpdate(                     │
       │    productId: product.id,                       │
       │    variants: [{ id: variantId, price: "1499" }] │
       │  )                                              │
       │  → Shopify auto-creates 1 default variant       │
       │    when a product is created                    │
       │  → We update its price in this step             │
       └─────────────────────────────────────────────────┘

     WHY TWO STEPS?
     → ProductCreateInput (Oct 2025 API) does NOT accept "variants" field
     → Price must be set separately via productVariantsBulkUpdate

     return { created: 10, errors: [] }

     ═══════════════════════════════════════════════════
            │
            ▼
     React Router AUTO-REVALIDATES the loader
     → Loader runs again automatically after action
     → Fetches fresh product list (now includes 10 new products)
     → Re-matches against trends
     → Table updates with new matching products
            │
            ▼
     useEffect detects fetcher.data.created > 0
     → shopify.toast.show("10 sample products created")
```

---

## 6. "Refresh Trends" Flow

```
User clicks "Refresh Trends" button
            │
            ▼
     revalidator.revalidate()
     → revalidator.state = "loading" → button + table show loading state
            │
            ▼
     LOADER runs again (same as page load flow — Step 1 to Step 5)
     → Fetches latest products from Shopify
     → Calls Google Trends API again (fresh keywords)
     → Re-matches and returns updated results
            │
            ▼
     Table updates with fresh data
     revalidator.state = "idle" → loading states removed

KEY DIFFERENCE from Generate Products:
  Refresh = GET (re-runs loader only, no action)
  Generate = POST (runs action → then auto-re-runs loader)
```

---

## 7. Google Trends API — How It Works

```
googleTrends.dailyTrends({ trendDate: new Date(), geo: "IN" })
            │
            ▼
  Calls Google's internal (unofficial) endpoint:
  https://trends.google.com/trends/api/dailytrends?geo=IN&...
            │
            ▼
  Returns raw string (not clean JSON — has a prefix to strip)
            │
            ▼
  JSON.parse(raw)
  data.default.trendingSearchesDays[0].trendingSearches
            │
            ▼
  Array of trending searches:
  [
    { title: { query: "IPL 2025" }, formattedTraffic: "500K+" },
    { title: { query: "iPhone 16"}, formattedTraffic: "200K+" },
    ...up to 20 results
  ]
            │
            ▼
  Map to our format:
  [
    { keyword: "IPL 2025",  score: 100 },  ← rank 1
    { keyword: "iPhone 16", score: 96  },  ← rank 2
    { keyword: "...",       score: 92  },  ← rank 3
    ...
  ]
  Score formula: Math.max(10, 100 - (index * 4))

            │
   FAILS? (blocked / rate limited / network error)
            │
            ▼
  Returns MOCK_TRENDS_INDIA (20 product keywords)
  → Page still loads, user sees mock data silently
```

---

## 8. Matching Algorithm — Step by Step

```
Example:
  Product title : "Bluetooth Wireless Earphones Pro"
  Trend keyword : "Wireless Earphones"  (score: 98)

Step 1: titleLower = "bluetooth wireless earphones pro"

Step 2: Split keyword → ["wireless", "earphones"]

Step 3: Check each word:
  "wireless"  → found in title? YES ✓  → MATCH!

Step 4: Save to matched array:
  {
    id: "gid://shopify/Product/123",
    title: "Bluetooth Wireless Earphones Pro",
    status: "ACTIVE",
    price: "1499.00",
    currencyCode: "INR",
    matchedKeyword: "Wireless Earphones",
    trendScore: 98
  }

Step 5: BREAK — don't check remaining trends for this product
        (ensures one keyword per product, takes highest-scoring match)

Final: Sort all matched products by trendScore DESC
       → Highest trending product appears first in table
```

---

## 9. UI State Machine

```
                    ┌─────────────────┐
                    │   PAGE LOADS    │
                    └────────┬────────┘
                             │
                    loader fetches data
                             │
              ┌──────────────┴──────────────┐
              │                             │
     trendingProducts = []          trendingProducts = [...]
              │                             │
              ▼                             ▼
   ┌────────────────────┐        ┌────────────────────┐
   │   EMPTY STATE      │        │   TABLE VIEW       │
   │                    │        │                    │
   │ "No trending       │        │  Product | Trend   │
   │  products found"   │        │  Keyword | Score   │
   │                    │        │  ────────────────  │
   │ [Generate Sample   │        │  Earphones | 98    │
   │  Products]         │        │  Yoga Mat  | 94    │
   └────────────────────┘        └────────────────────┘
              │                             │
              │ click "Generate"            │ click "Refresh"
              ▼                             ▼
   ┌────────────────────┐        ┌────────────────────┐
   │  GENERATING STATE  │        │  REFRESHING STATE  │
   │                    │        │                    │
   │  Button: loading   │        │  Button: loading   │
   │  Creating 10       │        │  Table: loading    │
   │  products...       │        │  Re-fetching       │
   └────────┬───────────┘        │  trends...         │
            │                    └────────┬───────────┘
            │ action returns              │ loader returns
            │ loader auto-reruns          │
            ▼                             ▼
   ┌────────────────────────────────────────────────────┐
   │               TABLE VIEW (updated)                 │
   │   + Toast: "10 sample products created"            │
   └────────────────────────────────────────────────────┘
```

---

## 10. Shopify GraphQL — Key Concepts

```
WHY GraphQL (not REST)?
  → Shopify uses GraphQL for its Admin API
  → You ask for exactly the fields you need (no over-fetching)
  → One endpoint: /admin/api/2025-10/graphql.json

QUERY (read data):
  query {
    products(first: 250) {      ← how many to fetch
      edges {                   ← "Connection" pattern
        node {                  ← the actual product object
          id
          title
        }
      }
    }
  }

  WHY edges → node?
  → Shopify paginates all lists using the "Relay Connection" pattern
  → edges = list of items
  → node  = the actual object
  → Always unwrap: .edges.map(e => e.node)

MUTATION (write data):
  mutation {
    productCreate(product: { title: "..." }) {
      product { id }
      userErrors { field message }   ← ALWAYS check this!
    }
  }

  WHY userErrors?
  → Shopify mutations NEVER return HTTP 4xx/5xx for validation errors
  → Response is always HTTP 200
  → Business logic errors come back inside userErrors[]
  → If you don't check userErrors, you'll miss failures silently

RATE LIMITS:
  → Shopify uses a "cost" system (each query costs points)
  → Complex queries cost more
  → Exceeded? → Shopify returns HTTP 429
  → That's why we create products SEQUENTIALLY (not all at once)
```

---

## 11. Key Files — What Each Does

| File | Role | Key Exports |
|------|------|-------------|
| `app/routes/app.jsx` | Navigation layout, wraps all /app/* routes in AppProvider | `loader`, default component with `<s-app-nav>` |
| `app/routes/app.trending-products.jsx` | Full page: data fetching + mutations + UI | `loader`, `action`, default component, `headers` |
| `app/utils/trends.server.js` | Server-only: trends API + matching logic | `getTrendingKeywords()`, `matchProductsWithTrends()` |

---

## 12. Things to Remember

```
1. authenticate.admin(request)
   → Call in EVERY loader and action
   → Never skip — sessions can expire anytime

2. userErrors vs HTTP errors
   → GraphQL mutations: always check userErrors[]
   → HTTP errors: caught by React Router's ErrorBoundary

3. Two-step product creation (Oct 2025 API)
   → productCreate     → creates product + default variant
   → productVariantsBulkUpdate → sets price on that variant
   → Cannot set price during productCreate anymore

4. .server.js suffix
   → Vite NEVER sends this code to the browser
   → Use for: API keys, server-only packages, DB calls

5. Loader auto-revalidates after action
   → You NEVER need to manually refresh after a POST
   → React Router does it automatically

6. useFetcher vs useRevalidator
   → useFetcher  = submit a POST (create/update/delete)
   → useRevalidator = re-run the loader (refresh data)

7. <s-link> not <a>
   → <a> breaks out of the embedded iframe
   → Always use <s-link> for navigation inside the app

8. Google Trends API is unofficial
   → Works locally, may be blocked on servers
   → Always have a fallback (mock data)
```

---

## 13. Complete Request Lifecycle (One-Line Summary Per Step)

```
1. User clicks nav link          → Browser sends GET /app/trending-products
2. app.jsx loader                → Validates Shopify session token
3. trending-products loader      → Gets admin client, fetches 250 products via GraphQL
4. trends.server.js              → Calls Google Trends API for India (or returns mock)
5. matchProductsWithTrends()     → Finds products whose titles contain trend keywords
6. loader returns data           → React Router sends JSON to browser
7. Component renders             → useLoaderData() → renders table or empty state
8. User clicks "Generate"        → POST → action creates 10 products (2 API calls each)
9. Action returns                → React Router re-runs loader automatically
10. Table updates                → Shows newly created trending products
11. User clicks "Refresh"        → revalidator.revalidate() → re-runs loader (step 3–7)
```
