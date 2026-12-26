import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { fetchAllArticles, getArticle, getArticlesByCategory } from "@/app/help/data";

describe("Help Center MDX articles (#1984)", () => {
  it("loads every article with a non-empty title, categorySlug, and body from MDX files", () => {
    const articles = fetchAllArticles();
    expect(articles.length).toBeGreaterThanOrEqual(5);

    for (const article of articles) {
      expect(article.slug.trim().length).toBeGreaterThan(0);
      expect(article.title.trim().length).toBeGreaterThan(0);
      expect(article.categorySlug.trim().length).toBeGreaterThan(0);
      expect(article.content.trim().length).toBeGreaterThan(20);
      // Frontmatter should be stripped from rendered markdown content
      expect(article.content.startsWith("---\n")).toBe(false);
    }
  });

  it("preserves all existing help article URLs and categories", () => {
    expect(getArticle("getting-started", "what-is-agora")?.title).toBe("What is Agora?");
    expect(getArticle("buying-tickets", "how-to-buy-tickets")?.title).toBe("How to Buy Tickets");
    expect(getArticle("stellar-web3", "understanding-ticket-purchases")).toBeDefined();
    expect(getArticle("stellar-web3", "gas-transaction-fees")).toBeDefined();
    expect(getArticle("stellar-web3", "how-to-set-up-stellar-wallet")).toBeDefined();

    expect(getArticlesByCategory("stellar-web3").length).toBeGreaterThanOrEqual(3);
  });

  it("contains no inline mockArticles in app/help/data.ts", () => {
    const dataTsPath = path.join(process.cwd(), "app", "help", "data.ts");
    const source = fs.readFileSync(dataTsPath, "utf8");
    expect(source).not.toContain("mockArticles");
  });
});
