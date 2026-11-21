/**
 * 插件常量：短名、全名与各类 DOM / 存储标识。
 * 短名沿用旧版调试键 fla，保持 window.top.OpaqueGlassDebugV2["fla"] 的调试方式可用。
 */
export class CONSTANTS {
    public static readonly PLUGIN_SHORT_NAME: string = "fla";
    public static readonly PLUGIN_FULL_NAME: string = "同步删除文件检查提示";

    public static readonly OBSERVER_WND_ID = `og_${CONSTANTS.PLUGIN_SHORT_NAME}_observer`;
    public static readonly MENU_WND_ID = `og_${CONSTANTS.PLUGIN_SHORT_NAME}_menu`;
    public static readonly STYLE_ID: string = `${CONSTANTS.PLUGIN_SHORT_NAME}-plugin-style`;
    public static readonly WND_TEMP_ID = `og_${CONSTANTS.PLUGIN_SHORT_NAME}_temp`;

    /** 结果图标，沿用旧版取值 */
    public static readonly ICON_WARN: string = "❌⚠";
    public static readonly ICON_QUESTION: string = "❓";
    public static readonly ICON_SUCCESS: string = "✅";

    /** 去重状态文件名，独立于设置文件 */
    public static readonly ALERT_STATE_FILE: string = "alert-state.json";
}
