import React, { useCallback, useEffect, useState } from 'react';
import type { Article, AutomationLog, Category, NewsSource, SiteSettings } from '../../types';
import { AdminLoginGate } from '../AdminLoginGate';
import { AdminDashboard } from './AdminDashboard';
import { articleHref, navigate } from '../../lib/router';

/**
 * Newsroom entry point. Loaded as a separate chunk only when /admin is opened,
 * so public visitors never download the dashboard code.
 */
type AdminAppProps = {
  settings: SiteSettings;
  categories: Category[];
  onSettingsChange: (settings: SiteSettings) => void;
  onCategoriesChange: (categories: Category[]) => void;
};

const ADMIN_ARTICLE_LIMIT = 1000;

export default function AdminApp({ settings, categories, onSettingsChange, onCategoriesChange }: AdminAppProps) {
  const [authenticated, setAuthenticated] = useState(false);
  const [articles, setArticles] = useState<Article[]>([]);
  const [sources, setSources] = useState<NewsSource[]>([]);
  const [logs, setLogs] = useState<AutomationLog[]>([]);

  const fetchArticles = useCallback(async () => {
    try {
      const response = await fetch('/api/articles?limit=' + ADMIN_ARTICLE_LIMIT + '&sort=newest&scope=admin', { cache: 'no-store' });
      if (response.ok) {
        const data = await response.json();
        setArticles(Array.isArray(data) ? data : []);
      }
    } catch {}
  }, []);

  const fetchSources = useCallback(async () => {
    try {
      const response = await fetch('/api/sources', { cache: 'no-store' });
      if (response.ok) setSources(await response.json());
    } catch {}
  }, []);

  const fetchLogs = useCallback(async () => {
    try {
      const response = await fetch('/api/logs', { cache: 'no-store' });
      if (response.ok) setLogs(await response.json());
    } catch {}
  }, []);

  const fetchCategories = useCallback(async () => {
    try {
      const response = await fetch('/api/categories?scope=admin', { cache: 'no-store' });
      if (response.ok) onCategoriesChange(await response.json());
    } catch {}
  }, [onCategoriesChange]);

  useEffect(() => {
    document.title = 'Newsroom | ' + (settings.names?.en || 'News Discover');
    let robots = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement('meta');
      robots.name = 'robots';
      document.head.appendChild(robots);
    }
    robots.content = 'noindex, nofollow';
  }, [settings.names]);

  useEffect(() => {
    if (!authenticated) return;
    fetchArticles();
    fetchSources();
    fetchLogs();
    fetchCategories();
  }, [authenticated, fetchArticles, fetchSources, fetchLogs, fetchCategories]);

  const updateSettings = async (next: Partial<SiteSettings>) => {
    try {
      const response = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      if (response.ok) onSettingsChange(await response.json());
    } catch (error) {
      console.error('Settings update error:', error);
    }
  };

  if (!authenticated) {
    return (
      <AdminLoginGate
        currentLang="en"
        onAuthenticated={() => setAuthenticated(true)}
        onReturnToSite={() => navigate('/')}
      />
    );
  }

  return (
    <AdminDashboard
      articles={articles}
      categories={categories}
      sources={sources}
      settings={settings}
      logs={logs}
      currentLang="en"
      onClose={() => {
        fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
        setAuthenticated(false);
        navigate('/');
      }}
      onRefreshArticles={fetchArticles}
      onRefreshCategories={fetchCategories}
      onRefreshSources={fetchSources}
      onRefreshLogs={fetchLogs}
      onUpdateSettings={updateSettings}
      onSelectArticle={(article) => {
        const slug = article.translations?.en?.slug;
        if (slug) window.open(articleHref(article.category, slug), '_blank', 'noopener');
      }}
    />
  );
}
