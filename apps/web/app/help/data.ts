import fs from 'fs';
import path from 'path';

export interface Article {
  slug: string;
  title: string;
  categorySlug: string;
  content: string;
  /** Short SEO/meta description; falls back to a truncated excerpt of content when absent. */
  summary?: string;
}

const DEFAULT_CATEGORY_SLUG = 'stellar-web3';

// Helper to extract title from markdown heading when frontmatter omits `title`
const extractTitle = (content: string): string => {
  const match = content.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : 'Untitled Document';
};

function parseFrontmatter(raw: string): {
  meta: Record<string, string>;
  body: string;
} {
  const normalized = raw.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { meta: {}, body: normalized };
  }

  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return { meta: {}, body: normalized };
  }

  const headerBlock = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5).replace(/^\n+/, '');
  const meta: Record<string, string> = {};

  for (const line of headerBlock.split('\n')) {
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim();
    const rawVal = line.slice(colonIdx + 1).trim();
    const unquoted = rawVal.replace(/^(['"])(.*)\1$/, '$2');
    if (key) {
      meta[key] = unquoted;
    }
  }

  return { meta, body };
}

function resolveHelpContentDir(): string {
  const direct = path.join(process.cwd(), 'content', 'help');
  if (fs.existsSync(direct)) return direct;
  return path.join(process.cwd(), 'apps', 'web', 'content', 'help');
}

// Load all help articles dynamically from MDX/MD files in content/help
export const fetchAllArticles = (): Article[] => {
  const articles: Article[] = [];

  try {
    const contentDir = resolveHelpContentDir();
    if (!fs.existsSync(contentDir)) {
      return articles;
    }

    const files = fs.readdirSync(contentDir).sort();
    for (const filename of files) {
      if (!filename.endsWith('.md') && !filename.endsWith('.mdx')) continue;
      const filePath = path.join(contentDir, filename);
      const raw = fs.readFileSync(filePath, 'utf8');
      const { meta, body } = parseFrontmatter(raw);
      const slug = filename.replace(/\.mdx?$/, '');
      const title = meta.title?.trim() || extractTitle(body);
      const categorySlug = meta.categorySlug?.trim() || DEFAULT_CATEGORY_SLUG;
      const summary = meta.summary?.trim() || undefined;

      articles.push({
        slug,
        title,
        categorySlug,
        content: body,
        ...(summary ? { summary } : {}),
      });
    }
  } catch (error) {
    console.error('Error reading help content directory:', error);
  }

  return articles;
};

export const getArticlesByCategory = (categorySlug: string): Article[] => {
  return fetchAllArticles().filter((a) => a.categorySlug === categorySlug);
};

export const getArticle = (categorySlug: string, slug: string): Article | undefined => {
  return fetchAllArticles().find((a) => a.categorySlug === categorySlug && a.slug === slug);
};
