import { Color, SpriteFrame } from 'cc';
import {
    DESSERT_BOARD_PALETTE,
    ThemeConfig,
    ThemeId,
} from './GameTypes';
import { ResManager } from './ResManager';

export const SWEET_CANDY_THEME: ThemeConfig = {
    id: 'dessert',
    name: 'Royal Pâtisserie',
    subtitle: 'Frosted sugar cookies, macaron pastry boxes & gummy candy bolts',
    boardPalette: DESSERT_BOARD_PALETTE,
    frameTintHex: '#ffffff',
    useGummyBounce: true,
    useCrumbParticles: true,
};

export class ThemeManager {
    private static _ins: ThemeManager | null = null;
    public static get ins(): ThemeManager {
        if (!this._ins) {
            this._ins = new ThemeManager();
        }
        return this._ins;
    }

    public get activeId(): ThemeId {
        return 'dessert';
    }

    public get activeConfig(): ThemeConfig {
        return SWEET_CANDY_THEME;
    }

    public getScrewSprite(colorId: number): SpriteFrame | null {
        return ResManager.ins.getGameplaySprite(`screw_${colorId}`);
    }

    public getScrewShaftSprite(): SpriteFrame | null {
        return ResManager.ins.getGameplaySprite('screw_shaft');
    }

    public getBoxSprite(colorId: number): SpriteFrame | null {
        return ResManager.ins.getGameplaySprite(`box_open_${colorId}`);
    }

    public getCoverSprite(colorId: number): SpriteFrame | null {
        return ResManager.ins.getGameplaySprite(`box_cover_${colorId}`);
    }

    public getLockedBoxSprite(): SpriteFrame | null {
        return ResManager.ins.getGameplaySprite('box_locked');
    }

    public getHoleSprite(): SpriteFrame | null {
        return ResManager.ins.getGameplaySprite('hole_socket');
    }

    public getCrateBackSprite(): SpriteFrame | null {
        return ResManager.ins.getGameplaySprite('crate_back');
    }

    public getCrateFrontSprite(): SpriteFrame | null {
        return ResManager.ins.getGameplaySprite('crate_front');
    }

    public getFlyGoldSprite(): SpriteFrame | null {
        return ResManager.ins.getGameplaySprite('fly_gold');
    }

    public getFxSprite(name: 'fx_sparkle' | 'fx_ring' | 'fx_crumb_0' | 'fx_crumb_1'): SpriteFrame | null {
        return ResManager.ins.getGameplaySprite(name);
    }

    public getGameBgSprite(): SpriteFrame | null {
        return ResManager.ins.getBgSprite('bg_game_patisserie');
    }

    public getMenuBgSprite(): SpriteFrame | null {
        return ResManager.ins.getBgSprite('bg_menu_patisserie');
    }

    public getTopFrameSprite(): SpriteFrame | null {
        return ResManager.ins.getUiSprite('ui_top_deck');
    }

    public getLogoSprite(): SpriteFrame | null {
        return ResManager.ins.getBgSprite('logo_screw_out');
    }

    public getBoardPalette(): string[] {
        return SWEET_CANDY_THEME.boardPalette;
    }

    public getBoardFrameColor(): Color {
        return new Color().fromHEX(SWEET_CANDY_THEME.frameTintHex);
    }
}
