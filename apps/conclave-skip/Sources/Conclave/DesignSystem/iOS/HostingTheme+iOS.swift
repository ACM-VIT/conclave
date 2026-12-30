#if os(iOS) && !SKIP
import SwiftUI
import UIKit

enum HostingTheme {
    static let coralUIColor = color(DesignTokens.coral)
    static let coralFill = Color(uiColor: coralUIColor)
    static let onCoral = Color(uiColor: UIColor { traits in
        guard traits[ConclaveInCallTrait.self] else { return color(DesignTokens.iosAppOnCoral) }
        return color(traits.accessibilityContrast == .high ? DesignTokens.iosInCallOnCoralHighContrast : DesignTokens.iosInCallOnCoral)
    })
    static let coralText = Color(uiColor: UIColor { traits in
        let highContrast = traits.accessibilityContrast == .high
        if traits.userInterfaceStyle != .dark {
            return color(highContrast ? DesignTokens.iosAppCoralTextLightHighContrast : DesignTokens.iosAppCoralTextLight)
        }
        if traits[ConclaveInCallTrait.self] {
            return color(highContrast ? DesignTokens.iosInCallCoralTextHighContrast : DesignTokens.iosInCallCoralText)
        }
        return color(highContrast ? DesignTokens.iosAppCoralTextDarkHighContrast : DesignTokens.iosAppCoralTextDark)
    })
    static let secondaryText = Color(uiColor: UIColor { traits in
        let highContrast = traits.accessibilityContrast == .high
        if traits.userInterfaceStyle != .dark {
            return color(highContrast ? DesignTokens.iosAppTextSecondaryLightHighContrast : DesignTokens.iosAppTextSecondaryLight)
        }
        if traits[ConclaveInCallTrait.self] { return .secondaryLabel }
        return color(highContrast ? DesignTokens.iosAppTextSecondaryDarkHighContrast : DesignTokens.iosAppTextSecondaryDark)
    })

    static let background = appearancePair(light: DesignTokens.iosAppBackgroundLight, dark: DesignTokens.iosAppBackgroundDark)
    static let card = appearancePair(light: DesignTokens.iosAppCardLight, dark: DesignTokens.iosAppCardDark)
    static let control = appearancePair(light: DesignTokens.iosAppControlLight, dark: DesignTokens.iosAppControlDark)
    static let text = appearancePair(light: DesignTokens.iosAppTextLight, dark: DesignTokens.iosAppTextDark)
    static let line = contrastAppearancePair(light: DesignTokens.iosAppLineLight, dark: DesignTokens.iosAppLineDark)
    static let mainButtonFill = contrastPair(DesignTokens.iosAppCoralFill, DesignTokens.iosAppCoralFillHighContrast)
    static let mainButtonPressedFill = contrastPair(DesignTokens.iosAppCoralFillPressed, DesignTokens.iosAppCoralFillHighContrast)
    static let secondButtonFill = appearancePair(light: DesignTokens.iosAppSecondButtonFillLight, dark: DesignTokens.iosAppSecondButtonFillDark)
    static let secondButtonEdge = contrastAppearancePair(light: DesignTokens.iosAppSecondButtonEdgeLight,
                                                         dark: DesignTokens.iosAppSecondButtonEdgeDark,
                                                         lightHighContrast: DesignTokens.iosAppSecondButtonEdgeLight)
    static let floatingActionLabel = Color(uiColor: UIColor { traits in
        if traits.userInterfaceStyle == .dark {
            return color(traits.accessibilityContrast == .high ? DesignTokens.coralBrightHighContrast : DesignTokens.coralBright)
        }
        return color(DesignTokens.coralDeepHighContrast)
    })

    static let inCallTextSecondary = contrastPair(DesignTokens.iosInCallTextSecondary, DesignTokens.iosInCallTextSecondaryHighContrast)

    static let inCallTextTertiary = contrastPair(DesignTokens.iosInCallTextTertiary, DesignTokens.iosInCallTextTertiaryHighContrast)

    static let inCallBorder = contrastPair(DesignTokens.iosInCallBorder, DesignTokens.iosInCallBorderHighContrast)

    static let inCallBorderStrong = contrastPair(DesignTokens.iosInCallBorderStrong, DesignTokens.iosInCallBorderStrongHighContrast)

    static let inCallLabelScrim = contrastPair(DesignTokens.iosInCallLabelScrim, DesignTokens.iosInCallLabelScrimHighContrast)

    static let inCallOnCoral = contrastPair(DesignTokens.iosInCallOnCoral, DesignTokens.iosInCallOnCoralHighContrast)

    static let inCallCoralText = contrastPair(DesignTokens.iosInCallCoralText, DesignTokens.iosInCallCoralTextHighContrast)

    static let inCallLeave = Color(uiColor: UIColor { traits in
        if traits.accessibilityContrast == .high { return color(DesignTokens.iosInCallLeaveHighContrast) }
        return UIColor.systemRed.resolvedColor(with: traits)
    })

    static let statusSuccess = appearancePair(light: DesignTokens.successLight, dark: DesignTokens.successDark)
    static let errorText = appearancePair(light: DesignTokens.androidLightError, dark: DesignTokens.androidDarkError)
    static let statusWarning = appearancePair(light: DesignTokens.warningLight, dark: DesignTokens.warningDark)

    static let statusLive = appearancePair(light: DesignTokens.liveLight, dark: DesignTokens.liveDark)

    static let disabledOpacity = ConclaveDisabledOpacity.ios

    static func token(_ argb: Int64) -> Color {
        Color(uiColor: color(argb))
    }

    private static func contrastPair(_ standard: Int64, _ highContrast: Int64) -> Color {
        Color(uiColor: UIColor { traits in
            color(traits.accessibilityContrast == .high ? highContrast : standard)
        })
    }

    private static func appearancePair(light: Int64, dark: Int64) -> Color {
        Color(uiColor: UIColor { traits in
            color(traits.userInterfaceStyle == .dark ? dark : light)
        })
    }

    private static func contrastAppearancePair(light: Int64, dark: Int64,
                                               lightHighContrast: Int64 = DesignTokens.iosAppLineLightHighContrast,
                                               darkHighContrast: Int64 = DesignTokens.iosAppLineDarkHighContrast) -> Color {
        Color(uiColor: UIColor { traits in
            let highContrast = traits.accessibilityContrast == .high
            if traits.userInterfaceStyle == .dark { return color(highContrast ? darkHighContrast : dark) }
            return color(highContrast ? lightHighContrast : light)
        })
    }

    private static func color(_ argb: Int64) -> UIColor {
        UIColor(
            red: CGFloat((argb >> 16) & 0xFF) / 255,
            green: CGFloat((argb >> 8) & 0xFF) / 255,
            blue: CGFloat(argb & 0xFF) / 255,
            alpha: CGFloat((argb >> 24) & 0xFF) / 255
        )
    }
}
#endif
