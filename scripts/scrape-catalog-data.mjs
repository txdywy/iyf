// 人工维护的节目资料（scrape.mjs 共用）：精选种子库、豆瓣条目、TMDB 英文搜索名和 ID 直连映射。
// 只放数据，不放逻辑；改动这里不需要碰抓取流程。

export const DOUBAN_SUBJECT_URLS = {
  '孤单又灿烂的神-鬼怪': 'https://movie.douban.com/subject/26761935/',
  '酒鬼都市男女': 'https://movie.douban.com/subject/35460374/',
  '机智的监狱生活': 'https://movie.douban.com/subject/27081753/',
  '闪亮的西瓜': 'https://movie.douban.com/subject/36117731/',
  '海岸村恰恰恰': 'https://movie.douban.com/subject/35296153/',
  '机智的医生生活': 'https://movie.douban.com/subject/33464863/',
  '大力女都奉顺': 'https://movie.douban.com/subject/26776093/',
  '欢迎来到王之国': 'https://movie.douban.com/subject/35876191/',
  '举重妖精金福珠': 'https://movie.douban.com/subject/26882230/',
  '非常律师禹英禑': 'https://movie.douban.com/subject/35524446/',
  '奇怪的律师禹英禑': 'https://movie.douban.com/subject/35524446/',
  '死期将至': 'https://movie.douban.com/subject/35991840/',
  '金秘书为何那样': 'https://movie.douban.com/subject/30181455/',
  '社内相亲': 'https://movie.douban.com/subject/35400242/',
  '文森佐': 'https://movie.douban.com/subject/35131278/',
  '我的ID是江南美人': 'https://movie.douban.com/subject/30232208/',
  '触及真心': 'https://movie.douban.com/subject/30304086/',
  '秘密森林': 'https://movie.douban.com/subject/26934346/',
  '未生': 'https://movie.douban.com/subject/25870057/',
  '极限挑战第一季': 'https://movie.douban.com/subject/26387728/',
  '奔跑吧兄弟': 'https://movie.douban.com/subject/25899362/',
  '脱口秀大会': 'https://movie.douban.com/subject/27099227/',
};

export const CHINESE_RUNNING_MAN_FALLBACK_COVER = 'https://image.tmdb.org/t/p/original/jOl12DTFiMcp9ga2KaEKwt5H8oo.jpg';

// ── 精选推荐库(韩剧 + 综艺) — 补充 API 无法直接获取的内容 ──
// 综艺种子不写季号，代表“最新一季”，规则见 CLAUDE.md「Key Data Flow」。
export const SEED_KDRAMAS = [
  // ── 2026 新剧 ──
  { id:'seed_kd_2026_01', title:'爱情怎么翻译', year:2026, score:9.5, playCount:2550623, contentType:'爱情', actor:'金宣虎,高允贞,福士苍汰,李伊潭,崔佑成', description:'跨语言爱情故事,金宣虎与高允贞主演。2026年度口碑最高韩剧。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2026_02', title:'21世纪大君夫人', year:2026, score:8.6, playCount:2130916, contentType:'喜剧·爱情·奇幻', actor:'李知恩,边佑锡,鲁常泫,孔升延', description:'IU与边佑锡主演的奇幻爱情。古代大君夫人穿越到现代,笑料不断又浪漫满分。2026年度爆款。', totalEpisodes:16, isComplete:false, currentEpisode:8, regional:'韩国', lang:'韩语', isSerial:true },
  { id:'seed_kd_2026_03', title:'订阅男友', year:2026, score:8.8, playCount:519747, contentType:'喜剧·爱情', actor:'金智秀,徐仁国,孔敏晶', description:'BLACKPINK金智秀主演的浪漫喜剧。10集完结,轻松甜蜜。', totalEpisodes:10, isComplete:true, currentEpisode:10, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2026_04', title:'理事长和我的秘密关系', year:2026, score:8.4, playCount:857533, contentType:'爱情', actor:'崔振赫,吴涟序,洪宗玄,金多顺', description:'霸道理事长的办公室秘密恋情。12集完结,轻松甜蜜。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2026_05', title:'在你的灿烂季节', year:2026, score:8.4, playCount:814231, contentType:'剧情·治愈', actor:'李圣经,蔡钟协,李美淑', description:'李圣经主演的治愈系剧情剧。12集完结,温暖感人。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2026_06', title:'努力克服自卑的我们', year:2026, score:8.5, playCount:124774, contentType:'剧情·喜剧', actor:'具教焕,高允贞,吴正世,姜末琴', description:'具教焕与高允贞主演的成长喜剧。正在连载,口碑出色。', totalEpisodes:12, isComplete:false, currentEpisode:6, regional:'韩国', lang:'韩语', isSerial:true },
  { id:'seed_kd_2026_07', title:'死亡之花', year:2026, score:8.6, playCount:258558, contentType:'剧情·悬疑', actor:'厉云,成东日,琴赛璐', description:'厉云与成东日主演的悬疑剧情。8集完结,口碑出色。', totalEpisodes:8, isComplete:true, currentEpisode:8, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2026_08', title:'春日狂热', year:2026, score:7.9, playCount:680669, contentType:'爱情', actor:'安普贤,李主傧,车叙元', description:'安普贤主演的浪漫爱情剧。12集完结,轻松甜蜜。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2026_09', title:'给你宇宙', year:2026, score:7.6, playCount:813744, contentType:'剧情·青春', actor:'裴仁赫,卢正义,朴栖含', description:'裴仁赫与卢正义主演的青春剧情。12集完结,热度高。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2026_10', title:'权欲之巅', year:2026, score:7.9, playCount:563881, contentType:'剧情·政治', actor:'朱智勋,河智苑,林珍娜,吴正世', description:'朱智勋与河智苑主演的政治权谋剧。10集完结,演技派云集。', totalEpisodes:10, isComplete:true, currentEpisode:10, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2026_11', title:'秒杀爱情', year:2026, score:7.6, playCount:90543, contentType:'喜剧·爱情', actor:'安孝燮,蔡元彬,金汎,高斗心', description:'安孝燮与蔡元彬主演的浪漫喜剧。正在连载,轻松有趣。', totalEpisodes:16, isComplete:false, currentEpisode:4, regional:'韩国', lang:'韩语', isSerial:true },
  { id:'seed_kd_2026_12', title:'赌金', year:2026, score:7.2, playCount:71886, contentType:'剧情', actor:'朴宝英,金圣喆,李光洙,金熙元', description:'朴宝英与李光洙主演的剧情剧。正在连载,阵容豪华。', totalEpisodes:16, isComplete:false, currentEpisode:2, regional:'韩国', lang:'韩语', isSerial:true },
  { id:'seed_kd_2026_13', title:'魔女之吻', year:2026, score:6.7, playCount:356464, contentType:'爱情·奇幻', actor:'朴敏英,魏嘏隽,金正贤', description:'朴敏英与魏嘏隽主演的奇幻爱情。12集完结。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2026_14', title:'今天开始是人类', year:2026, score:7.2, playCount:335117, contentType:'爱情·奇幻', actor:'金惠奫,朴所罗门,张东柱', description:'金惠奫与朴所罗门主演的奇幻爱情。12集完结。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2026_15', title:'菜鸟炊事兵', titleAliases:['菜鸟伙房兵', 'The Legend of Kitchen Soldier'], year:2026, score:8.9, playCount:53208, contentType:'喜剧·奇幻', actor:'朴志训,尹敬浩,韩东希,李洪耐,郑雄仁', description:'改编自同名漫画的军营成长喜剧。菜鸟新兵在游戏教学的帮助下开启炊事兵生活,奇幻设定和生活化笑点并存,轻松有趣又解压。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'韩国', lang:'韩语', isSerial:true },
  // ── 2025 热播韩剧 ──
  { id:'seed_kd_2025_03', title:'凌晨两点的灰姑娘', year:2025, score:6.5, playCount:300000, contentType:'喜剧·爱情', actor:'申铉彬,文相敏', description:'财阀千金发现男友身份后收钱分手的故事。但剧本薄弱口碑差，豆瓣仅5分，不建议观看。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2025_04', title:'问问星星吧', year:2025, score:7.8, playCount:200000, contentType:'喜剧·爱情·科幻', actor:'李敏镐,孔晓振', description:'宇航员和妇产科医生在太空站的浪漫喜剧。韩剧史上首部太空题材,新颖有趣。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2025_05', title:'我的完美秘书', year:2025, score:8.1, playCount:250000, contentType:'喜剧·爱情·职场', actor:'韩志旼,李浚赫', description:'冷面女CEO和万能男秘书的反转职场恋爱。轻松搞笑,化学反应满分。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2025_07', title:'善意的竞争', year:2025, score:8.8, playCount:2033366, contentType:'剧情·悬疑·惊悚·青春', actor:'李惠利,郑秀斌,姜惠元,吴友利,崔荣宰', description:'精英学校中,少女们在激烈竞争中发展出危险关系。改编自同名网漫的悬疑青春剧。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2025_08', title:'那家伙是黑炎龙', year:2025, score:8.1, playCount:661136, contentType:'喜剧·爱情', actor:'文佳煐,崔显旭,林世美', description:'游戏女主播和黑炎龙的甜蜜恋爱。电竞题材轻喜剧,轻松有趣。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  // ── 2024 热播韩剧 ──
  { id:'seed_kd_2024_01', title:'泪之女王', year:2024, score:8.7, playCount:4207174, contentType:'喜剧·爱情', actor:'金秀贤,金智媛,朴成焄,郭东延', description:'金秀贤与金智媛主演的财阀爱情剧。2024年收视冠军,轻松甜蜜又有泪点。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2024_02', title:'照明商店', year:2024, score:8.9, playCount:946907, contentType:'奇幻·悬疑·剧情', actor:'朱智勋,朴宝英,严太九,金雪炫,李姃垠', description:'连接生死的神秘照明商店。奇幻悬疑剧,氛围感满分,每个故事都触动人心。', totalEpisodes:8, isComplete:true, currentEpisode:8, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2024_03', title:'低谷医生', year:2024, score:8.3, playCount:829404, contentType:'喜剧·爱情·医疗', actor:'朴信惠,朴炯植,尹博', description:'两位失意医生相遇后互相治愈的温暖喜剧。朴信惠和朴炯植的化学反应满分。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2024_04', title:'正年', year:2024, score:8.6, playCount:329008, contentType:'剧情·喜剧·音乐', actor:'金泰梨,辛睿恩,文素利,罗美兰', description:'天才少女国乐人的成长故事。金泰梨演技炸裂,笑中带泪的女性励志剧。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2024_05', title:'贞淑的推销', year:2024, score:8.3, playCount:527698, contentType:'喜剧·剧情', actor:'金素妍,金善映,李世熙', description:'1990年代保险推销员的创业喜剧。金素妍主演,轻松有趣又充满正能量。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2024_06', title:'好或坏的东载', year:2024, score:8.9, playCount:204186, contentType:'悬疑·犯罪·剧情', actor:'李浚赫,朴成雄', description:'秘密森林衍生剧。检察官东载游走灰色地带的故事。演技派对决,节奏紧凑。', totalEpisodes:10, isComplete:true, currentEpisode:10, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2025_01', title:'背着善宰跑', year:2024, score:9.0, playCount:500000, contentType:'喜剧·爱情·奇幻', actor:'边佑锡,金惠奫', description:'穿越时空的甜蜜奇幻爱情,顶级偶像和铁粉的浪漫故事。2024年现象级韩剧,轻松治愈必看。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2025_02', title:'妈妈朋友的儿子', year:2024, score:8.3, playCount:350000, contentType:'喜剧·爱情', actor:'丁海寅,庭沼珉', description:'青梅竹马长大后的甜蜜重逢恋爱。治愈系浪漫喜剧,满满的温暖和笑料。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2025_06', title:'法官大人', year:2024, score:8.4, playCount:180000, contentType:'剧情·喜剧·法律', actor:'孙贤周,金明民', description:'严厉法官和菜鸟检察官的法庭喜剧。正义与搞笑并存,节奏明快。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  // ── 2022-2023 高口碑韩剧 ──
  { id:'seed_kd_2023_02', title:'超异能族', year:2023, score:9.3, playCount:2552693, contentType:'剧情·奇幻·动作', actor:'柳承龙,韩孝周,赵寅成,车太贤,高允贞', description:'超能力家族的热血故事。Disney+口碑大爆,融合亲情与动作,笑泪交织。', totalEpisodes:20, isComplete:true, currentEpisode:20, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2022_01', title:'黑暗荣耀', year:2022, score:9.2, playCount:2776014, contentType:'剧情·悬疑', actor:'宋慧乔,李到晛,林智妍,廉惠兰,朴成焄', description:'校园暴力受害者精心布局复仇的故事。宋慧乔颠覆性演出,Netflix全球爆红。', totalEpisodes:8, isComplete:true, currentEpisode:8, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2022_02', title:'财阀家的小儿子', year:2022, score:7.9, playCount:3300465, contentType:'剧情·奇幻·职场', actor:'宋仲基,李星民,申贤彬', description:'重生为财阀家小儿子的逆袭人生。宋仲基主演,2022年末收视爆棚。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_2022_03', title:'王后伞下', year:2022, score:8.7, playCount:551312, contentType:'剧情·喜剧·古装', actor:'金惠秀,金海淑,文相敏', description:'王后为保护儿子们在宫廷中斗智斗勇。金惠秀气场全开,古装版虎妈喜剧。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  // ── 经典轻松韩剧 ──
  { id:'seed_kd_c01', title:'请回答1988', year:2015, score:9.7, playCount:999999, contentType:'剧情·喜剧·家庭', actor:'李惠利,柳俊烈,朴宝剑', description:'双门洞五家人的温暖日常。韩剧天花板,笑泪交织,百看不厌。', totalEpisodes:20, isComplete:true, currentEpisode:20, regional:'韩国', lang:'韩语', isSerial:false, isClassic:true },
  { id:'seed_kd_c02', title:'机智的医生生活', year:2020, score:9.5, playCount:800000, contentType:'剧情·喜剧·生活', actor:'曹政奭,柳演锡,郑敬淏,金大明,田美都', description:'五位医生好友的温馨日常。治愈系天花板,笑中带泪。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false, isClassic:true },
  { id:'seed_kd_c03', title:'机智的监狱生活', year:2017, score:9.4, playCount:700000, contentType:'剧情·喜剧', actor:'朴海秀,郑京浩,丁海寅', description:'明星棒球手入狱后的搞笑温馨故事。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false, isClassic:true },
  { id:'seed_kd_c04', title:'孤单又灿烂的神-鬼怪', year:2016, score:9.0, playCount:900000, contentType:'剧情·喜剧·奇幻·爱情', actor:'孔刘,金高银,李栋旭', description:'鬼怪和新娘的奇幻浪漫。笑料百出又催泪的经典。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false, isClassic:true },
  { id:'seed_kd_c05', title:'大力女都奉顺', year:2017, score:8.6, playCount:600000, contentType:'喜剧·爱情·动作', actor:'朴宝英,朴炯植', description:'拥有怪力的女主和CEO的甜蜜搞笑恋爱。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false, isClassic:true },
  { id:'seed_kd_c06', title:'举重妖精金福珠', year:2016, score:8.6, playCount:550000, contentType:'喜剧·爱情·青春', actor:'李圣经,南柱赫', description:'举重少女和游泳少年的清新校园恋爱。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false, isClassic:true },
  { id:'seed_kd_c07', title:'文森佐', year:2021, score:8.6, playCount:750000, contentType:'剧情·喜剧·犯罪', actor:'宋仲基,全汝彬', description:'黑手党顾问用非常手段对抗恶势力。黑色幽默爽剧。', totalEpisodes:20, isComplete:true, currentEpisode:20, regional:'韩国', lang:'韩语', isSerial:false, isClassic:true },
  { id:'seed_kd_c08', title:'未生', year:2014, score:9.3, playCount:500000, contentType:'剧情·职场', actor:'任时完,姜素拉,李圣旻', description:'围棋少年的职场成长故事。真实深刻,引发共鸣。', totalEpisodes:20, isComplete:true, currentEpisode:20, regional:'韩国', lang:'韩语', isSerial:false, isClassic:true },
  { id:'seed_kd_c09', title:'我的ID是江南美人', year:2018, score:8.0, playCount:400000, contentType:'剧情·爱情·青春', actor:'林秀香,车银优', description:'整容后进入大学的女孩面对偏见与真爱。青春治愈。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_c10', title:'金秘书为何那样', year:2018, score:8.4, playCount:650000, contentType:'喜剧·爱情', actor:'朴叙俊,朴敏英', description:'自恋副会长和完美秘书的搞笑办公室恋爱。甜到上头。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_c11', title:'触及真心', year:2019, score:8.1, playCount:450000, contentType:'喜剧·爱情', actor:'李栋旭,刘仁娜', description:'过气女星到律师事务所当秘书的甜蜜恋爱。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_c12', title:'社内相亲', year:2022, score:8.3, playCount:700000, contentType:'喜剧·爱情', actor:'安孝燮,金世正', description:'替朋友相亲却遇到公司老板的搞笑误会恋爱。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_c13', title:'酒鬼都市男女', year:2022, score:8.8, playCount:350000, contentType:'喜剧·生活', actor:'李善彬,韩善伙,郑恩地', description:'三个酒鬼好友的生活日常。轻松搞笑,姐妹情深。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_c14', title:'海岸村恰恰恰', year:2021, score:8.7, playCount:600000, contentType:'喜剧·爱情·生活', actor:'申敏儿,金宣虎', description:'都市女医生和海边万能男的治愈恋爱。温暖满分。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_c15', title:'非常律师禹英禑', year:2022, score:8.6, playCount:800000, contentType:'剧情·喜剧', actor:'朴恩斌,姜泰伍,姜其永', description:'自闭症天才律师的成长故事。温暖治愈,充满感动。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_c16', title:'闪亮的西瓜', year:2023, score:8.8, playCount:400000, contentType:'喜剧·奇幻·青春', actor:'厉云,崔显旭,薛仁雅', description:'穿越回1995年的青春音乐奇幻剧。热血搞笑又感人。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_c17', title:'欢迎来到王之国', year:2023, score:8.0, playCount:500000, contentType:'喜剧·爱情', actor:'李俊昊,林允儿', description:'财阀继承人和酒店员工的甜宠恋爱。轻松甜蜜。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_c18', title:'死期将至', year:2023, score:8.5, playCount:350000, contentType:'剧情·奇幻·喜剧', actor:'徐仁国,朴素丹', description:'死亡后不断重生的奇幻黑色幽默。创意满分。', totalEpisodes:8, isComplete:true, currentEpisode:8, regional:'韩国', lang:'韩语', isSerial:false },
  // ── 悬疑探案(适度推荐,非血腥) ──
  { id:'seed_kd_s01', title:'信号', year:2016, score:9.2, playCount:600000, contentType:'悬疑·犯罪·剧情', actor:'李帝勋,赵震雄,金惠秀', description:'通过无线电连接过去和现在的刑警破案故事。悬疑烧脑,经典中的经典。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
  { id:'seed_kd_s02', title:'秘密森林', year:2017, score:9.1, playCount:400000, contentType:'悬疑·犯罪·剧情', actor:'曹承佑,裴斗娜', description:'失去情感的检察官和正义女警联手破案。', totalEpisodes:16, isComplete:true, currentEpisode:16, regional:'韩国', lang:'韩语', isSerial:false },
];

export const SEED_VARIETY = [
  // ════════════════════════════════════════════════════════════════
  // 2026 热门轻松搞笑综艺（重点扩充）
  // ════════════════════════════════════════════════════════════════
  // ── 户外竞技/游戏搞笑 ──
  { id:'seed_var_2026_01', title:'奔跑吧', year:2026, score:7.5, playCount:500000, contentType:'真人秀·竞技·搞笑', actor:'李晨,郑恺,沙溢,白鹿,范丞丞,周深', description:'经典户外竞技真人秀,欢乐撕名牌大战,2026全新季爆笑回归。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true, updateMsg:'周五' },
  { id:'seed_var_2026_02', title:'王牌对王牌', year:2026, score:7.8, playCount:450000, contentType:'真人秀·游戏·搞笑', actor:'沈腾,贾玲,关晓彤,华晨宇,宋亚轩', description:'经典室内游戏综艺,沈腾贾玲的爆笑组合,2026年笑闹继续。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true, updateMsg:'周六' },
  { id:'seed_var_2026_03', title:'极限挑战', year:2026, score:7.2, playCount:350000, contentType:'真人秀·竞技·搞笑', actor:'黄渤,黄磊,罗志祥,张艺兴', description:'男人帮的极限挑战,笑料不断,2026新征程开启。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_07', title:'你好星期六', year:2026, score:7.6, playCount:380000, contentType:'真人秀·游戏·搞笑', actor:'何炅,檀健次,王鹤棣,秦霄贤,李雪琴', description:'快乐大本营精神续作,何炅带队,每期嘉宾互动游戏,轻松搞笑不断档。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true, updateMsg:'周六' },
  { id:'seed_var_2026_08', title:'萌探探探案', year:2026, score:7.4, playCount:320000, contentType:'真人秀·推理·搞笑', actor:'孙红雷,沙溢,黄子韬,杨迪,宋亚轩', description:'萌探家族欢乐探案,沉浸式剧本杀+搞笑互动,笑到停不下来。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_09', title:'青春环游记', year:2026, score:7.3, playCount:290000, contentType:'真人秀·旅行·搞笑', actor:'贾玲,杨洋,范丞丞,杨迪,郎朗', description:'青春旅行团边走边玩,游戏环节爆笑连连,治愈又欢乐。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },

  // ── 旅行/生活搞笑 ──
  { id:'seed_var_2026_04', title:'哈哈哈哈哈', year:2026, score:8.2, playCount:350000, contentType:'真人秀·旅行·搞笑', actor:'邓超,陈赫,鹿晗,范志毅,王勉', description:'五哈兄弟团欢乐旅行,公路喜剧+真实旅行,全程笑到停不下来。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  // seed_var_2026_10（现在就出发）已退役：无季号标题与已收录的“第4季”真实卡片重复，种子文案会覆盖来源事实。
  { id:'seed_var_2026_11', title:'五十公里桃花坞', year:2026, score:7.5, playCount:260000, contentType:'真人秀·生活·搞笑', actor:'宋丹丹,汪苏泷,李雪琴,王鹤棣,孟子义', description:'明星群居社交实验,尴尬与欢乐齐飞,真实又好笑。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_12', title:'种地吧', year:2026, score:8.5, playCount:420000, contentType:'真人秀·生活·搞笑', actor:'十个勤天,蒋敦豪,鹭卓,李耕耘', description:'十个年轻人真实种地,从播种到收获,热血又搞笑,治愈力满分。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_13', title:'快乐的大人', year:2026, score:7.8, playCount:220000, contentType:'真人秀·生活·搞笑', actor:'沈月,王敬轩,吴宇恒,周彦辰', description:'沈月和她的朋友们的真实日常,友情治愈,笑料自然不做作。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_14', title:'闪亮的日子', year:2026, score:7.6, playCount:180000, contentType:'真人秀·生活·搞笑', actor:'陆虎,张远,王栎鑫,陈楚生,苏醒', description:'再就业男团日常记录,真实友情+搞笑互动,轻松下饭。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_15', title:'快乐再出发', year:2026, score:8.3, playCount:310000, contentType:'真人秀·旅行·搞笑', actor:'陈楚生,苏醒,王栎鑫,张远,王铮亮,陆虎', description:'再就业男团的音乐旅行,熟人局的化学反应,笑中带泪的宝藏综艺。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_16', title:'你好生活', year:2026, score:7.4, playCount:200000, contentType:'真人秀·生活·搞笑', actor:'撒贝宁,尼格买提,康辉,李梓萌', description:'央视主持人团建综艺,慢生活+真诚对话,温馨又有趣。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_18', title:'向往的生活', year:2026, score:8.3, playCount:400000, contentType:'真人秀·生活·搞笑', actor:'何炅,黄磊,彭昱畅,张子枫', description:'田园慢生活综艺,温馨治愈,笑料不断。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },

  // ── 喜剧/脱口秀 ──
  { id:'seed_var_2026_19', title:'喜剧大会', year:2026, score:7.5, playCount:210000, contentType:'喜剧·竞演·搞笑', actor:'郭麒麟,李诞,谢娜,大张伟', description:'喜剧人竞演舞台,sketch小品+即兴喜剧,笑声不断。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  // seed_var_2026_20（脱口秀和TA的朋友们）已退役：没有可用封面，每轮富化后都被丢弃；实际节目以“第3季”条目收录。
  { id:'seed_var_2026_21', title:'喜人奇妙夜', year:2026, score:7.8, playCount:190000, contentType:'喜剧·竞演·搞笑', actor:'马东,黄渤,徐峥,于和伟', description:'一年一度喜剧大赛团队新作, Sketch喜剧竞演,创意与笑点齐飞。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_22', title:'德云斗笑社', year:2026, score:7.4, playCount:280000, contentType:'喜剧·相声·搞笑', actor:'郭德纲,于谦,岳云鹏,烧饼,孟鹤堂', description:'德云社团综,相声竞演+游戏互动,德云男孩的快乐源泉。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },

  // ── 音乐/舞台搞笑 ──
  { id:'seed_var_2026_24', title:'披荆斩棘的哥哥', year:2026, score:7.5, playCount:360000, contentType:'真人秀·音乐·竞演', actor:'陈小春,张智霖,李承铉,张云龙', description:'哥哥们的舞台竞演,兄弟情义+热血舞台,笑泪交织。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_25', title:'声生不息', year:2026, score:7.6, playCount:330000, contentType:'真人秀·音乐', actor:'何炅,王祖蓝,林子祥,叶倩文', description:'港乐/宝岛音乐盛典,金曲重现,情怀与感动并存。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_26', title:'我们的歌', year:2026, score:7.3, playCount:240000, contentType:'真人秀·音乐', actor:'林海,庾澄庆,那英,周深', description:'新老歌手搭档竞演,经典新唱,音乐碰撞出火花。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },

  // ── 密室/推理搞笑 ──
  // seed_var_2026_05（密室大逃脱）已退役：实际节目以“第8季”卡片收录，旧种子会降低其播放量等来源事实。
  { id:'seed_var_2026_27', title:'大侦探', year:2026, score:8.5, playCount:350000, contentType:'真人秀·推理·搞笑', actor:'何炅,张若昀,王鸥,魏晨,杨蓉', description:'明星推理探案,剧本杀沉浸体验,逻辑与笑料并存。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },

  // ── 美食/旅行/生活 新增 ──
  // seed_var_2026_28（地球超新鲜）已退役：实际节目以“第2季”卡片收录，旧种子会覆盖其来源简介。
  { id:'seed_var_2026_29', title:'中餐厅', year:2026, score:7.5, playCount:135000, contentType:'真人秀·美食·旅行', actor:'黄晓明,王俊凯,昆凌,靳梦佳', description:'明星海外开中餐厅,美食+旅行+跨文化碰撞,轻松治愈下饭综艺。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_30', title:'天才厨人', year:2026, score:7.6, playCount:114000, contentType:'真人秀·美食·搞笑', actor:'黄渤,吕严,马頔,王祖蓝', description:'明星厨艺大比拼,黄渤带队下厨,笑料百出的美食综艺。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_31', title:'天赐的声音', year:2026, score:7.4, playCount:97000, contentType:'真人秀·音乐', actor:'陈楚生,黄霄云,黄子弘凡', description:'音乐搭档竞演综艺,新老歌手碰撞,好听又好看。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_32', title:'奋斗吧人生', year:2026, score:7.3, playCount:166000, contentType:'真人秀·搞笑', actor:'陈赫,邓超,秦海璐', description:'陈赫邓超搭档真人秀,奋斗路上笑料不断,兄弟情满满。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_33', title:'风华合伙人', year:2026, score:7.2, playCount:268000, contentType:'真人秀·生活', actor:'吴彦祖,井胧,代旭,周柯宇', description:'明星合伙创业真人秀,吴彦祖跨界挑战,轻松有趣。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_34', title:'超燃青春的合唱', year:2026, score:7.3, playCount:349000, contentType:'真人秀·音乐·竞演', actor:'段奥娟,希林娜依·高,康可人', description:'青春合唱竞演综艺,热血舞台+团队合作,青春活力满满。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },
  { id:'seed_var_2026_35', title:'无限超越班', year:2026, score:7.5, playCount:1152000, contentType:'真人秀·竞演', actor:'曾志伟,郝蕾,何赛飞,刘涛', description:'演员竞演真人秀,导师阵容豪华,看点十足。', totalEpisodes:0, isComplete:false, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:true },

  // ════════════════════════════════════════════════════════════════
  // 经典必看搞笑综艺
  // ════════════════════════════════════════════════════════════════
  { id:'seed_var_c01', title:'奔跑吧兄弟', year:2014, score:7.8, playCount:800000, contentType:'真人秀·竞技·搞笑', actor:'邓超,李晨,陈赫,郑恺,王宝强,Angelababy', description:'初代跑男团的经典撕名牌,爆笑回忆,国产综艺里程碑。', coverImg:CHINESE_RUNNING_MAN_FALLBACK_COVER, totalEpisodes:0, isComplete:true, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:false, isClassic:true },
  { id:'seed_var_c02', title:'极限挑战第一季', year:2015, score:9.2, playCount:700000, contentType:'真人秀·竞技·搞笑', actor:'黄渤,孙红雷,黄磊,罗志祥,王迅,张艺兴', description:'男人帮初代经典,神一般的综艺,智商与笑点的巅峰对决。', totalEpisodes:12, isComplete:true, currentEpisode:12, regional:'大陆', lang:'国语', isSerial:false, isClassic:true },
  { id:'seed_var_c03', title:'明星大侦探', year:2016, score:9.0, playCount:600000, contentType:'真人秀·推理·搞笑', actor:'何炅,撒贝宁,吴映洁,白敬亭,王鸥', description:'明星推理探案综艺,烧脑又搞笑,综N代口碑标杆。', totalEpisodes:0, isComplete:true, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:false, isClassic:true },
  { id:'seed_var_c04', title:'脱口秀大会', year:2017, score:8.5, playCount:500000, contentType:'脱口秀·搞笑', actor:'李诞,王建国,呼兰,杨笠,庞博', description:'脱口秀选手的爆笑舞台,年度热梗制造机,笑到肚子疼。', totalEpisodes:0, isComplete:true, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:false, isClassic:true },
  { id:'seed_var_c05', title:'欢乐喜剧人', year:2015, score:8.0, playCount:450000, contentType:'喜剧·竞演·搞笑', actor:'郭德纲,沈腾,宋小宝,贾玲,岳云鹏', description:'喜剧人巅峰对决,小品相声轮番上阵,欢乐不停歇。', totalEpisodes:0, isComplete:true, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:false, isClassic:true },
  { id:'seed_var_c06', title:'吐槽大会', year:2016, score:7.8, playCount:400000, contentType:'脱口秀·搞笑', actor:'李诞,张绍刚,池子,王建国', description:'明星嘉宾互相吐槽,犀利幽默,解压爆笑综艺鼻祖。', totalEpisodes:0, isComplete:true, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:false, isClassic:true },
  { id:'seed_var_c07', title:'奇葩说', year:2014, score:8.2, playCount:380000, contentType:'脱口秀·辩论·搞笑', actor:'马东,蔡康永,高晓松,马薇薇,肖骁', description:'观点碰撞的辩论综艺,金句频出,好笑又有深度。', totalEpisodes:0, isComplete:true, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:false, isClassic:true },
  { id:'seed_var_c08', title:'快乐大本营', year:1997, score:8.0, playCount:900000, contentType:'真人秀·游戏·搞笑', actor:'何炅,谢娜,李维嘉,杜海涛,吴昕', description:'国民级综艺,游戏互动+明星嘉宾,几代人的快乐记忆。', totalEpisodes:0, isComplete:true, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:false, isClassic:true },
  { id:'seed_var_c09', title:'一年一度喜剧大赛', year:2021, score:8.6, playCount:350000, contentType:'喜剧·竞演·搞笑', actor:'马东,李诞,黄渤,徐峥,于和伟', description:' Sketch喜剧竞演天花板,土豆吕严蒋龙张弛等新人辈出,创意无限。', totalEpisodes:0, isComplete:true, currentEpisode:0, regional:'大陆', lang:'国语', isSerial:false, isClassic:true },
];

// 韩剧/综艺标题 → TMDB 搜索用英文名映射(提高命中率)
export const TITLE_EN_MAP = {
  // 韩剧 - 使用TMDB能精确匹配的搜索词
  '请回答1988': 'Reply 1988',
  '机智的医生生活': 'Hospital Playlist',
  '机智的监狱生活': 'Prison Playbook',
  '孤单又灿烂的神-鬼怪': 'Guardian The Lonely and Great God',
  '大力女都奉顺': 'Strong Woman Do Bong Soon',
  '举重妖精金福珠': 'Weightlifting Fairy Kim Bok-joo',
  '文森佐': 'Vincenzo',
  '未生': '미생',
  '我的ID是江南美人': '내 아이디는 강남미인',
  '金秘书为何那样': 'Whats Wrong with Secretary Kim',
  '触及真心': 'Touch Your Heart',
  '社内相亲': 'Business Proposal',
  '酒鬼都市男女': 'Work Later Drink Now',
  '海岸村恰恰恰': 'Hometown Cha-Cha-Cha',
  '非常律师禹英禑': 'Extraordinary Attorney Woo',
  '闪亮的西瓜': 'Twinkling Watermelon',
  '欢迎来到王之国': '킹더랜드',
  '死期将至': '死期将至',
  '信号': '시그널',
  '秘密森林': '비밀의 숲',
  '背着善宰跑': 'Lovely Runner',
  '妈妈朋友的儿子': '엄마친구아들',
  '凌晨两点的灰姑娘': 'Cinderella at 2AM',
  '问问星星吧': 'When the Stars Gossip',
  '我的完美秘书': '나의 완벽한 비서',
  '法官大人': '유어 아너',
  '善意的竞争': 'Friendly Rivalry',
  '奇怪的律师禹英禑': 'Extraordinary Attorney Woo',
  // 2022-2024 高口碑韩剧
  '泪之女王': 'Queen of Tears',
  '黑暗荣耀': 'The Glory',
  '超异能族': 'Moving',
  '21世纪大君夫人': 'The Embracing Empress',
  '照明商店': 'Light Shop',
  '财阀家的小儿子': 'Reborn Rich',
  '低谷医生': 'Doctor Slump',
  '王后伞下': 'Under the Queen\'s Umbrella',
  '正年': 'Jeong Nyeon',
  '贞淑的推销': 'A Virtuous Business',
  '好或坏的东载': 'Dongjae the Good or the Bad',
  '那家伙是黑炎龙': 'Black Flame Dragon',
  '财阀X刑警': 'Flex X Cop',
  '财阀X刑警第2季': 'Flex X Cop',
  // 2026 韩剧
  '爱情怎么翻译': 'The Art of Love',
  '订阅男友': 'Boyfriend on Demand',
  '理事长和我的秘密关系': 'Positively Yours',
  '菜鸟炊事兵': 'The Legend of Kitchen Soldier',
  '蔚蓝之春': 'Azure Spring',
  '在你的灿烂季节': 'In Your Brilliant Season',
  '努力克服自卑的我们': 'Our Inferiority Complex',
  '死亡之花': 'Flower of Death',
  '春日狂热': 'Spring Fever',
  '给你宇宙': 'Give You the Universe',
  '权欲之巅': 'Beyond Power',
  '秒杀爱情': 'Love at First Sight',
  '赌金': 'The Bet',
  '魔女之吻': 'Witch Kiss',
  '今天开始是人类': 'Starting Today I Am Human',
  '超能路人甲': 'The WONDERfools',
  '大叔再出招': 'Fifties Professionals',
  '医到孤岛爱上你': 'Doctor on the Edge',
  '新进职员姜会长': 'The New Employee Chairman Kang',
  '明天也要上班！': '내일도 출근',
  '最后一排的男孩': 'Notes from the Last Row',
  '好，我们离婚吧': 'OK! Let\'s Get Divorced',
  '好吧离婚吧': 'OK! Let\'s Get Divorced',
  // 综艺 - 直接用中文搜索
  '极限挑战第一季': '极限挑战',
  '王牌对王牌': 'Ace vs Ace',
  '极限挑战': 'Go Fighting!',
  '哈哈哈哈哈': '哈哈哈哈哈',
  '密室大逃脱': 'Great Escape',
  '向往的生活': 'Back to Field',
  '明星大侦探': 'Who\'s the Murderer',
  '脱口秀大会': 'Rock & Roast',
  '奔跑吧兄弟': 'Keep Running',
  '奔跑吧': 'Keep Running',
  '披荆斩棘的哥哥': 'Call Me by Fire',
  '青春环游记': '青春环游记',
  '萌探探探案': 'The Detectives\' Adventures',
  '种地吧': 'Become a Farmer',
  '德云斗笑社': '德云斗笑社',
  '欢乐喜剧人': '欢乐喜剧人',
  '一年一度喜剧大赛': 'Super Sketch Show',
  '五十公里桃花坞': '50km桃花坞',
  '你好星期六': 'Hello, Saturday',
  '快乐大本营': 'Happy Camp',
  '快乐的大人': '快乐的大人',
  '快乐再出发': 'Go for Happiness',
  '闪亮的日子': '闪亮的日子',
  '我们的歌': 'Singing with Legends',
  '声生不息': 'Infinity and Beyond',
  '大侦探': 'Who\'s the Murderer',
  '你好生活': 'Hello Life',
  '现在就出发': '现在就出发',
  '脱口秀和TA的朋友们': '脱口秀和TA的朋友们',
  '喜人奇妙夜': 'Super Sketch Show',
  '综艺大热门': '綜藝大熱門',
  '金星脱口秀': '金星秀',
  'BTS综艺年代记': 'BTS Variety Chronicle',
  '喜剧者联盟': '喜剧者联盟',
  '地球超新鲜': 'Go Green',
  '天才厨人': 'Genius Chef',
  '天赐的声音': 'The Treasured Voice',
  '奋斗吧人生': 'Strive for Life',
  '风华合伙人': 'Youth Partners',
  '超燃青春的合唱': 'Youth Choir',
  '无限超越班': '无限超越班',
  '中餐厅': 'Chinese Restaurant',
  '食神·百厨大战': '食神百厨大战',
  '开始推理吧': '推理开始了',
  '脱口秀反跨年': '脱口秀反跨年',
  '今晚80后脱口秀': '今晚80后脱口秀',
  '脱口秀小会': '脱口秀小会',
  '跨界喜剧王': '跨界喜剧王',
  '豆豆农场': '豆豆农场',
  '妻子的浪漫旅行': '妻子的浪漫旅行',
};

// 已知标题 → TMDB ID 直接映射,跳过搜索(搜索命中率低的中文/韩文标题)
export const TMDB_ID_MAP = {
  // Mad Concrete Dreams（대한민국에서 건물주 되는 법），固定已核实的主体而非中文译名搜索。
  '在韩国成为房主的方法': { id: 281965, kind: 'tv', year: 2026, regional: '韩国', mediaType: '电视剧' },
  '解不开的我们': { id: 318634, kind: 'tv', year: 2026, regional: '韩国', mediaType: '电视剧' },
  '最后一桌': { id: 316702, kind: 'tv', year: 2026, regional: '韩国', mediaType: '电视剧' },
  // 日韩合拍，TMDB 登记为日本剧（中文名《莓好遇见你》），按地区和中文名都匹配不到。
  '爱上草莓的季节': { id: 305551, kind: 'tv', year: 2026, regional: '韩国', mediaType: '电视剧' },
  // TMDB 中文名《BOSS的甜蜜诱惑》（보스의 노골적 취향），与来源译名无共同词。
  '老板的露骨取向': { id: 326975, kind: 'tv', year: 2026, regional: '韩国', mediaType: '电视剧' },
  '明天也要上班！': { id: 289763, kind: 'tv' },
  '忙忙碌碌寻宝藏': { id: 259700, kind: 'tv' },
  '我们的宿舍': { id: 294253, kind: 'tv' },
  '好，我们离婚吧': { id: 276470, kind: 'tv' },
  '好吧离婚吧': { id: 276470, kind: 'tv' },
  '그래, 이혼하자': { id: 276470, kind: 'tv' },
  // 同名作品很多，限定这部韩剧的年份、地区和类型。
  '暑假': { id: 335951, kind: 'tv', year: 2026, regional: '韩国', mediaType: '电视剧' },
};
