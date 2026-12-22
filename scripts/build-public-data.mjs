#!/usr/bin/env node

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertBuildOutputPath, resolveBuildOutput } from './build-output-path.mjs';
import { applyVerifiedKoreanDrama, buildKoreanHotList, loadKoreanDramaEvidence, projectKoreanBroadcast } from './korean-drama-sources.mjs';
import { applyVerifiedVarietyPremiere } from './tmdb-season-evidence.mjs';
import { publicShowFacts } from './show-facts.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { isShowDataset, isDetailDataset } = createRequire(import.meta.url)('../js/app.js');
const outputPath = resolveBuildOutput(root, process.argv.slice(2), 'site/data/shows.json', 'build-public-data.mjs');

const detailsPath = assertBuildOutputPath(root, join(dirname(outputPath), 'details.json'));
if (detailsPath === outputPath) throw new Error('Public list output must not name the reserved details.json file');

const source = JSON.parse(readFileSync(join(root, 'data', 'shows.json'), 'utf8'));
const PUBLIC_SHOW_FIELDS = [
  'id', 'seedId', 'publicId', 'legacyIds', 'legacyMarkKeys', 'title', 'titleAliases', 'mediaType', 'regional', 'lang', 'year',
  'score', 'tmdbRating', 'playCount', 'recommendScore', 'aiScore', 'aiReason',
  'contentType', 'actor', 'description', 'descriptionSource', 'coverImg', 'publishTime', 'firstPublishTime',
  'firstSeenAt', 'scrapedAt', 'lastLiveAt', 'updateMsg',
  'updateStatus', 'totalEpisodes', 'currentEpisode', 'isComplete', 'isSerial',
  'isStalled', 'isClassic', 'isNew', 'primaryUrl', 'primaryUrlSource',
  'yfspUrl', 'tmdbUrl', 'doubanUrl', 'wikipediaUrl', 'imdbUrl',
  'tmdbCoverPending', 'coverQuality',
];
// 前端把缺省、null、空字符串、空数组和 false 标记视为同一含义；这些值不必逐条下发。
// 首次发现时间、观测时间、更新信息与简介来源按原值保留，维持公开字段的既有语义。
const VERBATIM_FIELDS = new Set(['id', 'title', 'firstSeenAt', 'scrapedAt', 'updateMsg', 'descriptionSource']);
const DETAIL_FIELDS = new Set(['description', 'descriptionSource', 'aiReason']);
const detailRows = [];
const FLAG_FIELDS = new Set(['isComplete', 'isSerial', 'isStalled', 'isClassic', 'isNew', 'tmdbCoverPending']);

function isEmptyOptional(field, value) {
  if (VERBATIM_FIELDS.has(field)) return false;
  if (value === null || value === '') return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return FLAG_FIELDS.has(field) && value === false;
}

// 判断停更以快照生成时间为准，两处构建得到同样的字节。
const snapshotTime = Date.parse(source.generatedAt || source.lastUpdated);

function projectShow(rawShow) {
  const show = publicShowFacts(rawShow, snapshotTime);
  const projected = {};
  const detail = {};
  for (const field of PUBLIC_SHOW_FIELDS) {
    if (Object.hasOwn(show, field) && !isEmptyOptional(field, show[field])) {
      (DETAIL_FIELDS.has(field) ? detail : projected)[field] = show[field];
    }
  }
  if (Object.keys(detail).length) {
    projected.detailIndex = detailRows.length;
    detailRows.push(detail);
  }
  const broadcast = projectKoreanBroadcast(show.broadcast);
  if (broadcast) projected.broadcast = broadcast;
  return projected;
}

if (!Array.isArray(source.koreanDramas) || !Array.isArray(source.chineseVariety)) {
  throw new Error('data/shows.json is missing public recommendation arrays');
}

const koreanEvidence = loadKoreanDramaEvidence();
const koreanDramas = source.koreanDramas.map(show => applyVerifiedKoreanDrama(show, koreanEvidence, source.koreanSignals));
// Actions 与 Cloudflare 分别构建。榜周和播放观测以已提交数据为准，构建时钟不能改变文件字节。
const hot = buildKoreanHotList(koreanDramas, koreanEvidence, source.koreanSignals, source.generatedAt);
const publicData = {
  lastUpdated: source.lastUpdated,
  generatedAt: source.generatedAt,
  sourceStatus: source.sourceStatus,
  stats: {
    koreanDramas: source.koreanDramas.length,
    chineseVariety: source.chineseVariety.length,
  },
  koreanDramas: koreanDramas.map(projectShow),
  chineseVariety: source.chineseVariety.map(show => projectShow(applyVerifiedVarietyPremiere(show, koreanEvidence))),
  ...(hot ? { koreanHot: { weekStart: hot.weekStart, weekEnd: hot.weekEnd, shows: hot.shows.map(show => ({
    ...projectShow(show), hotEvidence: show.hotEvidence, ...(show.recentPlays ? { recentPlays: show.recentPlays } : {}),
  })) } } : {}),
};

// Bind the exact ordered detail rows; list-only updates can reuse their saved sidecar.
const detailRevision = createHash('sha256').update(JSON.stringify({version: 1, details: detailRows})).digest('hex');
publicData.detailRevision = detailRevision;
const detailPayload = JSON.stringify({detailRevision, details: detailRows});
const payload = JSON.stringify(publicData);
if (!isShowDataset(JSON.parse(payload)) || !isDetailDataset(JSON.parse(detailPayload), detailRevision)) {
  throw new Error('Invalid public recommendation payload');
}

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(detailsPath, `${detailPayload}\n`, 'utf8');
writeFileSync(outputPath, `${payload}\n`, 'utf8');
console.log(`Built public data: ${outputPath} (${Buffer.byteLength(payload)} bytes)`);
console.log(`Built public details: ${detailsPath} (${Buffer.byteLength(detailPayload)} bytes)`);
