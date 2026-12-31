import { CARD_PRIMARY, CardPage, SmallCard } from "./components/CardFrame";

export default function NotFound() {
  return (
    <CardPage>
      <SmallCard title="Page not found" detail="Check the link and try again.">
        <a href="/" className={CARD_PRIMARY}>
          Home
        </a>
      </SmallCard>
    </CardPage>
  );
}
