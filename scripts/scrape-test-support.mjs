// 测试专用：scrape.mjs 在测试里按脚本放进 vm 执行（去掉 import 行），
// 拆出去的模块要以同名全局变量注入。人工维护的数据每次深拷贝一份，
// 某个用例改动种子或映射表时不会影响后续用例，与拆分前每次重新求值源码的效果一致。
import * as scrapeTitles from './scrape-titles.mjs';
import * as scrapeCatalogData from './scrape-catalog-data.mjs';
import * as seasonEvidence from './tmdb-season-evidence.mjs';
import * as showFacts from './show-facts.mjs';

export function scrapeModuleGlobals() {
  return { ...scrapeTitles, ...seasonEvidence, ...showFacts, ...structuredClone({ ...scrapeCatalogData }) };
}
