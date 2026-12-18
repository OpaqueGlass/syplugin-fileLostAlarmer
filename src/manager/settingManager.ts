import { debugPush, getPluginInstance } from "siyuan-plugin-uni-helper/core";
import {
    ConfigProperty,
    TabProperty,
    createSettingManager,
} from "siyuan-plugin-uni-helper/settings";

/**
 * 设置键名与旧版 settings.json 保持一致，便于 transferOldSetting 直接迁移。
 * 数值阈值沿用旧版默认值 50，旧用户已有值会覆盖默认值。
 */
const defaultSetting: any = {
    checkMissingAssets: true,
    checkRepoSnapshotSingleTypeCount: 50,
    checkLastSnapshotRemoveThreshold: 50,
    checkLastSnapshot3rdFileLostThreshold: 50,
    checkDocDeleteBlockThreshold: 10,
    checkDocModifyBlockThreshold: 10,
    alwaysShowSummaryDialog: false,
};

let tabProperties: Array<TabProperty> = [];

/**
 * 设置项初始化，需在语言包载入后（registerPlugin 之后）调用。
 */
export function initSettingProperty() {
    tabProperties.push(
        new TabProperty({"key": "check", "iconKey": "iconPackageCheck", props: [
            new ConfigProperty({"key": "checkMissingAssets", "type": "SWITCH"}),
            new ConfigProperty({"key": "checkRepoSnapshotSingleTypeCount", "type": "NUMBER", min: 0, max: 1200}),
            new ConfigProperty({"key": "checkLastSnapshotRemoveThreshold", "type": "NUMBER", min: 0, max: 1200}),
            new ConfigProperty({"key": "checkLastSnapshot3rdFileLostThreshold", "type": "NUMBER", min: 0, max: 1200}),
            new ConfigProperty({"key": "checkDocDeleteBlockThreshold", "type": "NUMBER", min: 0, max: 1200}),
            new ConfigProperty({"key": "checkDocModifyBlockThreshold", "type": "NUMBER", min: 0, max: 1200}),
            new ConfigProperty({"key": "alwaysShowSummaryDialog", "type": "SWITCH"}),
        ]}),
        new TabProperty({"key": "about", "iconKey": "iconInfo", props: [
            new ConfigProperty({"key": "aboutAuthor", "type": "TIPS"}),
            new ConfigProperty({"key": "debugMode", "type": "SWITCH"}),
        ]}),
    );
}

/**
 * 旧版 settings.json 迁移：删除过时键，与默认值合并。
 * 新用户没有旧文件时引擎会直接使用 defaultSetting，不会走到这里。
 */
async function transferOldSetting() {
    const oldSettings = await getPluginInstance().loadData("settings.json");
    if (oldSettings == null || oldSettings == "") {
        return null;
    }
    let newSetting = Object.assign({}, oldSettings);
    for (let key of Object.keys(newSetting)) {
        if (!(key in defaultSetting)) {
            delete newSetting[key];
        }
    }
    newSetting = Object.assign(Object.assign({}, defaultSetting), newSetting);
    debugPush("旧设置转换结果", newSetting);
    return newSetting;
}

function applySettings() {
    debugPush("设置已更新");
}

const settingManager = createSettingManager({
    defaultSetting,
    currentVersion: 20261121,
    tabs: () => tabProperties,
    transferOld: transferOldSetting,
    onChanged: applySettings,
    debugSwitchKey: "debugMode",
});

export const {
    loadSettings,
    saveSettings,
    getGSettings,
    getReadOnlyGSettings,
    getDefaultSettings,
    getTabProperties,
} = settingManager;
