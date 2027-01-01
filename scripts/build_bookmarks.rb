#!/usr/bin/env ruby
# frozen_string_literal: true

# 从 Obsidian 的 Bookmarks 文件夹生成站点的收藏数据 `_data/bookmarks.json`。
#
# 数据来源:
#   - `Bmarks-*.md`:每个文件一个分类,`## 小节` 分组,`- [[笔记]] — 一句话` 为条目
#   - 每个条目的同名笔记:front matter 里的 title / link / domain / tags / status
#
# 用法:
#   ruby scripts/build_bookmarks.rb [书签目录]
#
# 不传目录时默认读取 iCloud Obsidian 里的 42devops/References/Bookmarks。

require "json"
require "yaml"
require "date"

DEFAULT_DIR = File.expand_path(
  "~/Library/Mobile Documents/iCloud~md~obsidian/Documents/42devops/References/Bookmarks"
)

# 站点上的分类顺序
CATEGORY_ORDER = %w[ai dev software learning reading].freeze

# 条目标题过长的兜底截断长度(字符)
MAX_TITLE = 120

def warn_line(msg)
  warn "  ! #{msg}"
end

def parse_front_matter(text)
  match = text.match(/\A---\s*\n(.*?)\n---\s*(?:\n|\z)/m)
  return {} unless match

  data = YAML.safe_load(match[1], permitted_classes: [Date, Time], aliases: true)
  data.is_a?(Hash) ? data : {}
rescue Psych::Exception => e
  warn_line("front matter 解析失败: #{e.message}")
  {}
end

def parse_category_file(path)
  text = File.read(path, encoding: "utf-8")
  fm = parse_front_matter(text)

  title = fm["title"].to_s
  name = title.include?("·") ? title.split("·", 2).last.strip : File.basename(path, ".md").sub(/\ABmarks-/, "")

  tags = Array(fm["tags"]).map(&:to_s)
  id = tags.map { |t| t[/\Abookmark\/(.+)\z/, 1] }.compact.first
  id ||= File.basename(path, ".md").sub(/\ABmarks-/, "")

  sections = []
  current = nil

  text.each_line do |raw|
    line = raw.strip
    if (m = line.match(/\A##\s+(.+)\z/))
      current = { "name" => m[1].strip, "items" => [] }
      sections << current
    elsif (m = line.match(/\A[-*]\s*\[\[([^\]|]+)(?:\|([^\]]+))?\]\]\s*[—–:：-]\s*(.+)\z/))
      current ||= begin
        sec = { "name" => "未分组", "items" => [] }
        sections << sec
        sec
      end
      slug = m[1].strip
      summary = m[3].strip
      current["items"] << { "slug" => slug, "summary" => summary }
    end
  end

  { "id" => id, "name" => name, "sections" => sections }
end

def first_http_url(text)
  text[/https?:\/\/[^\s)\]"'<>]+/]
end

def note_meta(slug, dir)
  path = File.join(dir, "#{slug}.md")
  return nil unless File.file?(path)

  text = File.read(path, encoding: "utf-8")
  fm = parse_front_matter(text)
  body = text.sub(/\A---\s*\n.*?\n---\s*\n?/m, "")

  link = fm["link"].to_s.strip
  link = fm["source"].to_s.strip if link.empty?
  url = link.match?(%r{\Ahttps?://}) ? link : nil
  url ||= first_http_url(fm["source"].to_s) if fm["source"].to_s.match?(%r{https?://})

  domain = fm["domain"].to_s.strip
  if domain.empty? && url
    domain = url[%r{\Ahttps?://([^/]+)}, 1].to_s
  end
  domain = "" unless url

  title = fm["title"].to_s.strip
  title = slug if title.empty?
  title = "#{title[0, MAX_TITLE - 1]}…" if title.length > MAX_TITLE

  tags = Array(fm["tags"]).map(&:to_s).reject { |t| t.start_with?("bookmark") }

  summary = fm["description"].to_s.strip
  summary = summary.gsub(/\s+/, " ")

  {
    "title" => title,
    "url" => url,
    "domain" => domain,
    "summary" => summary,
    "tags" => tags,
    "status" => fm["status"].to_s.strip,
    "body" => body
  }
end

dir = ARGV[0] || DEFAULT_DIR
unless File.directory?(dir)
  abort "书签目录不存在: #{dir}"
end

files = Dir.children(dir).select { |f| f.start_with?("Bmarks-") && f.end_with?(".md") }.sort
abort "没有找到 Bmarks-*.md 文件: #{dir}" if files.empty?

categories = files.map { |f| parse_category_file(File.join(dir, f)) }

categories.sort_by! do |cat|
  idx = CATEGORY_ORDER.index(cat["id"])
  [idx || CATEGORY_ORDER.length, cat["name"]]
end

total = 0
missing = 0
seen = {}

out_categories = categories.map do |cat|
  sections = cat["sections"].map do |sec|
    items = sec["items"].map do |entry|
      slug = entry["slug"]
      if seen[slug]
        warn_line("重复条目 #{slug}(出现在 #{seen[slug]} 与 #{cat['name']})")
      end
      seen[slug] = cat["name"]

      meta = note_meta(slug, dir)
      unless meta
        missing += 1
        warn_line("找不到笔记 #{slug}.md")
      end

      summary = entry["summary"].to_s.strip
      summary = meta["summary"].to_s if summary.empty? && meta
      url = meta ? meta["url"] : nil
      url = nil if url && url.empty?

      total += 1
      {
        "slug" => slug,
        "title" => meta ? meta["title"] : slug,
        "url" => url,
        "domain" => meta ? meta["domain"] : "",
        "summary" => summary,
        "tags" => meta ? meta["tags"] : [],
        "status" => meta ? (meta["status"] || "") : "",
        "note" => url.nil?
      }
    end

    {
      "name" => sec["name"],
      "count" => items.length,
      "items" => items
    }
  end

  item_count = sections.sum { |s| s["count"] }
  {
    "id" => cat["id"],
    "name" => cat["name"],
    "count" => item_count,
    "sections" => sections
  }
end

# 未被任何 Bmarks 文件收录的笔记
orphans = Dir.children(dir).select { |f| f.end_with?(".md") }
             .reject { |f| f.start_with?("Bmarks-", "00-") }
             .map { |f| File.basename(f, ".md") }
             .reject { |slug| seen.key?(slug) }
orphans.each { |slug| warn_line("笔记 #{slug}.md 未收录进任何分类") }

payload = {
  "generated_at" => Time.now.utc.strftime("%Y-%m-%d"),
  "total" => total,
  "categories" => out_categories
}

root = File.expand_path("..", __dir__)
out_path = File.join(root, "_data", "bookmarks.json")
Dir.mkdir(File.dirname(out_path)) unless Dir.exist?(File.dirname(out_path))
File.write(out_path, JSON.pretty_generate(payload) + "\n", encoding: "utf-8")

puts "已生成 #{out_path}"
puts "  分类 #{out_categories.length} 个 · 小节 #{out_categories.sum { |c| c['sections'].length }} 个 · 条目 #{total} 条"
puts "  无外链(笔记类)条目 #{out_categories.sum { |c| c['sections'].sum { |s| s['items'].count { |i| i['note'] } } }} 条"
puts "  缺失笔记 #{missing} 条 · 未收录笔记 #{orphans.length} 条" if missing.positive? || orphans.any?
