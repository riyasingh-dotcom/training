import { useEffect } from "react";
import { useFetcher, useLoaderData, useRevalidator } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getProductTrendScores } from "../utils/trends.server";

const GET_PRODUCTS_QUERY = `#graphql
  query getTrendingProducts {
    products(first: 250) {
      edges {
        node {
          id
          title
          status
          priceRangeV2 {
            minVariantPrice {
              amount
              currencyCode
            }
          }
        }
      }
    }
  }
`;

// Step 1: Create the product — returns the default variant ID needed for price update
const CREATE_PRODUCT_MUTATION = `#graphql
  mutation createSampleProduct($product: ProductCreateInput!) {
    productCreate(product: $product) {
      product {
        id
        title
        variants(first: 1) {
          edges {
            node {
              id
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

// Step 2: Set price on the default variant after product is created
const UPDATE_VARIANT_PRICE_MUTATION = `#graphql
  mutation updateVariantPrice($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      userErrors {
        field
        message
      }
    }
  }
`;

const SAMPLE_PRODUCTS = [
  { title: "Bluetooth Wireless Earphones Pro", price: "1499.00", status: "ACTIVE" },
  { title: "Premium Yoga Mat Anti-Slip", price: "899.00", status: "ACTIVE" },
  { title: "Women's Ethnic Wear Kurta Set", price: "1299.00", status: "ACTIVE" },
  { title: "Men's Running Sports Shoes", price: "2499.00", status: "ACTIVE" },
  { title: "Stainless Steel Water Bottle 1L", price: "499.00", status: "ACTIVE" },
  { title: "Air Purifier HEPA Filter Home", price: "8999.00", status: "ACTIVE" },
  { title: "Laptop Stand Adjustable Foldable", price: "1199.00", status: "ACTIVE" },
  { title: "Electric Kettle Fast Boil 1.5L", price: "799.00", status: "ACTIVE" },
  { title: "Cotton Bedsheet King Size Set", price: "1599.00", status: "ACTIVE" },
  { title: "LED Desk Lamp USB Rechargeable", price: "699.00", status: "ACTIVE" },
];

export const loader = async ({ request }) => {
  const { admin } = await authenticate.admin(request);

  const response = await admin.graphql(GET_PRODUCTS_QUERY);
  const json = await response.json();

  if (!json.data?.products) {
    return { trendingProducts: [], loaderError: "Failed to fetch products from your store." };
  }

  const products = json.data.products.edges.map((edge) => edge.node);

  // Score every product title directly against Google Trends interest-over-time
  const productTitles = products.map((p) => p.title);
  const trendScores = await getProductTrendScores(productTitles, "IN");

  // Build scored list: skip products with no Google Trends data (score === 0)
  const trendingProducts = products
    .map((product) => ({
      id: product.id,
      title: product.title,
      status: product.status,
      price: product.priceRangeV2?.minVariantPrice?.amount ?? "0.00",
      currencyCode: product.priceRangeV2?.minVariantPrice?.currencyCode ?? "INR",
      trendScore: trendScores.get(product.title) ?? 0,
    }))
    .filter((p) => p.trendScore > 0)
    .sort((a, b) => b.trendScore - a.trendScore);

  return { trendingProducts, loaderError: null };
};

export const action = async ({ request }) => {
  const { admin } = await authenticate.admin(request);

  const created = [];
  const errors = [];

  for (const productDef of SAMPLE_PRODUCTS) {
    // Step 1: Create product (no variants field — not supported in ProductCreateInput)
    const createResponse = await admin.graphql(CREATE_PRODUCT_MUTATION, {
      variables: { product: { title: productDef.title, status: productDef.status } },
    });
    const createJson = await createResponse.json();
    const createErrors = createJson.data?.productCreate?.userErrors ?? [];

    if (createErrors.length > 0) {
      errors.push({ title: productDef.title, userErrors: createErrors });
      continue;
    }

    const product = createJson.data.productCreate.product;
    const variantId = product.variants.edges[0]?.node?.id;

    // Step 2: Set price on the default variant that Shopify auto-creates
    if (variantId) {
      await admin.graphql(UPDATE_VARIANT_PRICE_MUTATION, {
        variables: {
          productId: product.id,
          variants: [{ id: variantId, price: productDef.price }],
        },
      });
    }

    created.push(product);
  }

  return { created: created.length, errors };
};

export default function TrendingProducts() {
  const { trendingProducts, loaderError } = useLoaderData();
  const fetcher = useFetcher();
  const shopify = useAppBridge();
  const revalidator = useRevalidator();

  const isGenerating =
    ["loading", "submitting"].includes(fetcher.state) &&
    fetcher.formMethod === "POST";
  const isRefreshing = revalidator.state === "loading";

  useEffect(() => {
    if (fetcher.data?.created > 0) {
      shopify.toast.show(`${fetcher.data.created} sample products created`);
    }
    if (fetcher.data?.errors?.length > 0) {
      shopify.toast.show(
        `${fetcher.data.errors.length} products failed to create`,
        { isError: true },
      );
    }
  }, [fetcher.data, shopify]);

  return (
    <s-page heading="Trending Products">
      <s-button
        slot="primary-action"
        onClick={() => fetcher.submit({}, { method: "POST" })}
        {...(isGenerating ? { loading: true } : {})}
      >
        Generate Sample Products
      </s-button>

      <s-section heading="India Trending Products">
        <s-stack direction="block" gap="base">
          {fetcher.data?.errors?.length > 0 && (
            <s-banner tone="warning" heading="Some products could not be created">
              {fetcher.data.errors.map((e) => (
                <s-paragraph key={e.title}>
                  <s-text type="strong">{e.title}:</s-text>{" "}
                  {e.userErrors.map((ue) => ue.message).join(", ")}
                </s-paragraph>
              ))}
            </s-banner>
          )}

          {loaderError && (
            <s-banner tone="critical" heading="Error loading products">
              <s-paragraph>{loaderError}</s-paragraph>
            </s-banner>
          )}

          <s-button
            variant="secondary"
            onClick={() => revalidator.revalidate()}
            {...(isRefreshing ? { loading: true } : {})}
          >
            Refresh Trends
          </s-button>

          {!isRefreshing && trendingProducts.length === 0 && !loaderError && (
            <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
              <s-stack direction="block" gap="tight">
                <s-paragraph>No trending products found.</s-paragraph>
                <s-paragraph>
                  Click &quot;Generate Sample Products&quot; to create products
                  that match India&apos;s trending keywords.
                </s-paragraph>
              </s-stack>
            </s-box>
          )}

          {trendingProducts.length > 0 && (
            <s-table {...(isRefreshing ? { loading: true } : {})}>
              <s-table-header-row>
                <s-table-header>Product Title</s-table-header>
                <s-table-header>Status</s-table-header>
                <s-table-header format="currency">Price</s-table-header>
                <s-table-header format="numeric">Trend Score</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {trendingProducts.map((product) => (
                  <s-table-row key={product.id}>
                    <s-table-cell>{product.title}</s-table-cell>
                    <s-table-cell>
                      <s-badge
                        tone={product.status === "ACTIVE" ? "success" : "neutral"}
                      >
                        {product.status}
                      </s-badge>
                    </s-table-cell>
                    <s-table-cell>
                      {product.currencyCode} {product.price}
                    </s-table-cell>
                    <s-table-cell>{product.trendScore}</s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
