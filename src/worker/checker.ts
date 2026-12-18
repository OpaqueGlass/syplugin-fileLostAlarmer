import { postRequest } from "siyuan-plugin-uni-helper/api";
import { debugPush, warnPush } from "siyuan-plugin-uni-helper/core";
import { getReadOnlyGSettings } from "@/manager/settingManager";
import { showCompareDialog } from "@/worker/alertDialog";

/** 被移除的单个文件：title 用于展示，path 保留原始大小写供类型判断与跳转 */
export interface RemovedFileItem {
    title: string;
    path: string;
}

/** 单个文档在两次快照间的内容块级变更统计 */
export interface ContentChangeItem {
    title: string;
    path: string;
    deleted: number;   // left-only：旧有新无
    modified: number;
    moved: number;
}

/**
 * 一次检查的结果快照。字段命名沿用旧版单文件插件，便于人工比对迁移前后的行为。
 */
export interface CheckResult {
    assetsLostCount: number;
    repoSYFileLostCount: number;
    repoPNGFileLostCount: number;
    repoJPGFileLostCount: number;
    repoLastSnapshotRemoveList: RemovedFileItem[];
    repoLastSnapshotRemove3rdFileList: RemovedFileItem[];
    currentSyncTimeStr: string;
    previousSyncTimeStr: string;
    isMergeSync: boolean;
    snapshotNotEnough: boolean;
    needAlert: boolean;
    /** 去重指纹：参与对比的快照对 ID，快照不足时降级为资源缺失路径的拼接 */
    fingerprint: string;
    /** 内容变更检测结果，仅手动触发时填充 */
    contentChangeList: ContentChangeItem[];
    /** 内核不支持 diffDocVersions 时为 true，对话框据此给出说明 */
    contentChangeUnsupported: boolean;
}

interface SnapshotItem {
    id: string;
    memo: string;
    hCreated: string;
}

interface DiffRemovedFile {
    path: string;
    title: string;
}

/** 检查开始/结束的回调，供顶栏手动触发显示 toast 与忙碌态 */
export interface CheckHooks {
    onStart?: () => void;
    onFinish?: () => void;
}

/** 检查互斥标志：进行中时忽略后续触发，避免 sync-end 多轮叠加采集 */
let checking = false;

/**
 * 执行一次检查。forceShow 为顶栏手动点击，跳过去重直接弹窗。
 * hooks 仅在手动触发时传入，用于反馈；自动触发不传，不打扰用户。
 */
export async function runCheck(forceShow: boolean = false, hooks?: CheckHooks): Promise<void> {
    if (checking) {
        debugPush("检查进行中，忽略本次触发");
        return;
    }
    checking = true;
    try {
        hooks?.onStart?.();
        const data = await collectData(forceShow);
        debugPush("needAlert", data.needAlert, "forceShow", forceShow, "fingerprint", data.fingerprint);
        if (data.needAlert || getReadOnlyGSettings().alwaysShowSummaryDialog || forceShow) {
            await showCompareDialog(data, forceShow);
        }
    } finally {
        checking = false;
        hooks?.onFinish?.();
    }
}

/**
 * 采集资源缺失与快照对比数据。
 */
async function collectData(forceShow: boolean): Promise<CheckResult> {
    const data: CheckResult = {
        assetsLostCount: 0,
        repoSYFileLostCount: 0,
        repoPNGFileLostCount: 0,
        repoJPGFileLostCount: 0,
        repoLastSnapshotRemoveList: [],
        repoLastSnapshotRemove3rdFileList: [],
        currentSyncTimeStr: "N/A",
        previousSyncTimeStr: "N/A",
        isMergeSync: false,
        snapshotNotEnough: false,
        needAlert: false,
        fingerprint: "",
        contentChangeList: [],
        contentChangeUnsupported: false,
    };

    let needAlert = false;

    data.assetsLostCount = await checkAssets();
    if (data.assetsLostCount > 0) {
        needAlert = true;
    }

    const snapshotResult = await checkRepoSnapshot(data, forceShow);
    if (snapshotResult) {
        needAlert = true;
    }

    data.needAlert = needAlert;
    return data;
}

/**
 * 资源缺失检查。接口在最新内核仍存在，返回数组或 { missingAssets: [] } 两种形态均兼容。
 */
async function checkAssets(): Promise<number> {
    // 设置项开关生效：关闭时不发请求、不计数，避免用户关掉后仍被资源缺失告警打扰
    if (!getReadOnlyGSettings().checkMissingAssets) {
        debugPush("资源缺失检查已关闭，跳过");
        return 0;
    }
    let response: any;
    try {
        response = await postRequest({}, "/api/asset/getMissingAssets");
    } catch (e) {
        warnPush("资源缺失检查请求失败", e);
        return 0;
    }
    if (response?.code !== 0) {
        warnPush("资源缺失检查返回异常", response?.msg);
        return 0;
    }
    const payload = response.data;
    const list = Array.isArray(payload) ? payload : (payload?.missingAssets ?? []);
    debugPush("missingAssets", list);
    return Array.isArray(list) ? list.length : 0;
}

/**
 * 快照对比检查：比对最近两个快照的移除文件，按类型与阈值决定是否告警。
 * 返回是否需要告警；同时把指纹写入 data。
 */
async function checkRepoSnapshot(data: CheckResult, forceShow: boolean): Promise<boolean> {
    const setting = getReadOnlyGSettings();
    let snapshots: SnapshotItem[];
    try {
        const response = await postRequest({ page: 1 }, "/api/repo/getRepoSnapshots");
        if (response?.code !== 0) {
            warnPush("快照列表请求异常", response?.msg);
            return false;
        }
        snapshots = response.data?.snapshots ?? [];
    } catch (e) {
        warnPush("快照列表请求失败", e);
        return false;
    }

    if (!snapshots || snapshots.length < 3) {
        data.snapshotNotEnough = true;
        data.fingerprint = `insufficient:${snapshots?.length ?? 0}`;
        debugPush("快照数量不足，无法检测文件丢失情况");
        return false;
    }

    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
        ids.push(snapshots[i].id);
    }

    // 旧版依据 "[Sync] Cloud sync merge" 判断合并同步；最新内核（fork-siyuan repository.go）
    // 只产生 "[Sync] Cloud sync" 与 "[Sync] Cloud sync, completed in X.XXs" 两种 memo，
    // merge 变体已不存在。这里放宽为匹配同步快照前缀，避免判断恒为 false。
    data.isMergeSync = typeof snapshots[0].memo === "string"
        && snapshots[0].memo.includes("[Sync] Cloud sync");

    data.currentSyncTimeStr = snapshots[0].hCreated;
    data.previousSyncTimeStr = snapshots[1].hCreated;
    if (data.isMergeSync) {
        data.previousSyncTimeStr = snapshots[2].hCreated;
    }

    // 指纹取参与 diff 的快照对：同一对快照的重复检查视为同一条提示。
    data.fingerprint = `${ids[1]}|${ids[0]}`;

    let removeJPGFileCount = 0;
    let removePNGFileCount = 0;
    let removeSYFileCount = 0;
    const repoLastSnapshotRemoveList: RemovedFileItem[] = [];
    const repoLastSnapshotRemove3rdFileList: RemovedFileItem[] = [];

    let diff: any;
    try {
        diff = await postRequest({ left: ids[1], right: ids[0] }, "/api/repo/diffRepoSnapshots");
    } catch (e) {
        warnPush("快照对比请求失败", e);
        return false;
    }
    if (diff?.code !== 0) {
        warnPush("快照对比返回异常", diff?.msg);
        return false;
    }

    const removesRight: DiffRemovedFile[] = diff.data?.removesRight ?? [];
    for (const remove of removesRight) {
        const rawPath = remove.path ?? "";
        const lowerCasePath = rawPath.toLowerCase();
        const title = remove.title ?? "";
        // title 可能为空，用 path 末段兜底，避免表格出现空白行
        const displayTitle = title || lowerCasePath.split("/").pop() || rawPath;
        const item: RemovedFileItem = { title: displayTitle, path: rawPath };
        if (lowerCasePath.startsWith("/assets") || (lowerCasePath.endsWith(".sy") && !title.includes("conflict"))) {
            repoLastSnapshotRemoveList.push(item);
            switch (lowerCasePath.split(".").pop()) {
                case "jpg": { removeJPGFileCount++; break; }
                case "png": { removePNGFileCount++; break; }
                case "sy": { removeSYFileCount++; break; }
            }
            continue;
        }
        repoLastSnapshotRemove3rdFileList.push(item);
    }

    data.repoSYFileLostCount = removeSYFileCount;
    data.repoPNGFileLostCount = removePNGFileCount;
    data.repoJPGFileLostCount = removeJPGFileCount;
    data.repoLastSnapshotRemoveList = repoLastSnapshotRemoveList;
    data.repoLastSnapshotRemove3rdFileList = repoLastSnapshotRemove3rdFileList;

    debugPush("data_list", removeSYFileCount, removePNGFileCount, removeJPGFileCount, repoLastSnapshotRemoveList);

    let needAlert = false;
    if (removeJPGFileCount > setting.checkRepoSnapshotSingleTypeCount
        || removePNGFileCount > setting.checkRepoSnapshotSingleTypeCount
        || removeSYFileCount > setting.checkRepoSnapshotSingleTypeCount) {
        needAlert = true;
    }
    if (repoLastSnapshotRemoveList.length > setting.checkLastSnapshotRemoveThreshold) {
        needAlert = true;
    }
    // 旧版此处为空分支，第三方文件删除数从未参与告警判定，这里补齐。
    if (repoLastSnapshotRemove3rdFileList.length > 0
        && repoLastSnapshotRemove3rdFileList.length > setting.checkLastSnapshot3rdFileLostThreshold) {
        needAlert = true;
    }

    // 内容变更检测仅手动触发时运行：A 元数据筛候选 + C 内核块级 diff 精判。
    if (forceShow) {
        const contentAlert = await checkContentChanges(data, diff);
        if (contentAlert) {
            needAlert = true;
        }
    }
    return needAlert;
}

/**
 * hSize 是内核 humanize 后的字符串（如 "1.2 KB"、"512 B"），解析为字节数用于排序。
 */
function parseHSize(hSize: string): number {
    if (typeof hSize !== "string") {
        return 0;
    }
    const match = hSize.trim().match(/^([\d.]+)\s*(B|KB|MB|GB|TB)$/i);
    if (!match) {
        return 0;
    }
    const value = parseFloat(match[1]);
    const unit = match[2].toUpperCase();
    const factor: Record<string, number> = {
        B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4,
    };
    return value * (factor[unit] ?? 1);
}

interface DiffUpdateFile {
    fileID: string;
    title: string;
    path: string;
    hSize: string;
    updated: number;
}

/**
 * A 筛选 + C 精判，检测同一文档在两次快照间是否被大量删减或修改。
 * - A：从 updatesLeft/updatesRight 按 path 配对，仅保留 .sy 且两侧都存在；
 *       按 hSize 变化幅度降序取前 20 个作为候选，零额外请求。
 * - C：每个候选调一次 /api/history/diffDocVersions，统计 left-only/modified/moved 块数。
 * 任一候选的删减或修改块数超过阈值即告警。内核不支持或单文档异常时静默降级。
 * 返回是否因内容变更触发告警。
 */
async function checkContentChanges(data: CheckResult, diff: any): Promise<boolean> {
    const setting = getReadOnlyGSettings();
    const updatesLeft: DiffUpdateFile[] = diff.data?.updatesLeft ?? [];
    const updatesRight: DiffUpdateFile[] = diff.data?.updatesRight ?? [];

    // 按 path 建立右侧索引，统一反斜杠为正斜杠
    const rightByPath = new Map<string, DiffUpdateFile>();
    for (const file of updatesRight) {
        rightByPath.set((file.path ?? "").replace(/\\/g, "/"), file);
    }

    // A 筛选：仅 .sy 且两侧配对的文档，计算 hSize 变化幅度
    const candidates: Array<{ left: DiffUpdateFile; right: DiffUpdateFile; delta: number }> = [];
    for (const left of updatesLeft) {
        const normPath = (left.path ?? "").replace(/\\/g, "/");
        if (!normPath.endsWith(".sy")) {
            continue;
        }
        const right = rightByPath.get(normPath);
        if (!right) {
            continue;
        }
        candidates.push({
            left,
            right,
            delta: Math.abs(parseHSize(right.hSize) - parseHSize(left.hSize)),
        });
    }
    if (candidates.length === 0) {
        return false;
    }

    // 按变化幅度降序，取前 20 个
    candidates.sort((a, b) => b.delta - a.delta);
    const shortlist = candidates.slice(0, 20);
    debugPush("内容变更候选数", candidates.length, "精判数", shortlist.length);

    let haveAlert = false;
    for (const { left, right } of shortlist) {
        let diffResp: any;
        try {
            diffResp = await postRequest({
                left: { type: "snapshot", id: left.fileID, path: "", snapshot: "" },
                right: { type: "snapshot", id: right.fileID, path: "", snapshot: "" },
            }, "/api/history/diffDocVersions");
        } catch (e) {
            // 404 / 网络异常：内核大概率没有该接口，标记不支持并停止后续请求
            data.contentChangeUnsupported = true;
            warnPush("内容变更检测接口不可用，跳过", e);
            break;
        }
        if (diffResp?.code !== 0 || diffResp?.data == null) {
            data.contentChangeUnsupported = true;
            warnPush("内容变更检测返回异常，跳过", diffResp?.msg);
            break;
        }
        const result = diffResp.data;
        if (result.large || result.fallback) {
            // 超大文档或非块级内容：内核不返回 differences，跳过该文档
            debugPush("内容变更文档跳过（large/fallback）", left.path);
            continue;
        }
        const differences: Array<{ statuses: string[] }> = result.differences ?? [];
        let deleted = 0;
        let modified = 0;
        let moved = 0;
        for (const item of differences) {
            const statuses = item.statuses ?? [];
            if (statuses.includes("left-only")) {
                deleted++;
            }
            if (statuses.includes("modified")) {
                modified++;
            }
            if (statuses.includes("moved")) {
                moved++;
            }
        }
        data.contentChangeList.push({
            title: left.title || right.title || (left.path ?? "").split("/").pop() || "",
            path: left.path ?? "",
            deleted,
            modified,
            moved,
        });
        debugPush("内容变更明细", left.path, "删减", deleted, "修改", modified, "移动", moved);
        if (deleted > setting.checkDocDeleteBlockThreshold || modified > setting.checkDocModifyBlockThreshold) {
            haveAlert = true;
        }
    }
    return haveAlert;
}
